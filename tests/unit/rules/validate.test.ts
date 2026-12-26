import { describe, expect, it } from 'vitest';

import { createM9ContentRegistry } from '../../../src/simulation/core/m9Content';
import type { ContentPack } from '../../../src/simulation/core/registry';
import {
  M9_MAX_CHOICE_WHEN,
  M9_MAX_CHOICES_PER_RULE,
  M9_MAX_CONDITIONS_PER_RULE,
  M9_MAX_COSTS_PER_CHOICE,
  M9_MAX_EFFECTS_PER_CHOICE,
  M9_MAX_FIRES_PER_WORLD,
  M9_MAX_LABEL_KEY_LENGTH,
  M9_MAX_METER_BOUND,
  M9_MAX_TRIGGER_EVENT_TYPES,
  M9_MAX_WEIGHT_BP,
  M9_RULE_CAPABILITIES,
  M9_RULE_PREDICATE_VALUE_MAX,
  M9_RULE_PREDICATE_VALUE_MIN,
  type M9Capability,
  type M9Effect,
  type M9Predicate,
  type M9RuleDefinition,
} from '../../../src/simulation/rules/types';
import {
  m9RuleReferenceUniverseFromDefinitions,
  m9RuleReferenceUniverseFromRegistry,
  readM9RuleRecords,
  validateM9RuleDefinition,
  validateM9RuleSet,
  type M9RuleReferenceUniverse,
  type M9RuleValidationResult,
} from '../../../src/simulation/rules/validate';

const TEST_PACK: ContentPack = {
  id: 'm9-test',
  version: '1.0.0',
  definitions: [
    { id: 'm9-test:trait-a', kind: 'm9_trait', version: '1.0.0', data: { labelKey: 'trait.a' } },
    { id: 'm9-test:trait-b', kind: 'm9_trait', version: '1.0.0', data: { labelKey: 'trait.b' } },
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
      data: { labelKey: 'meter.b', min: 0, max: 1_000, initial: 1_000 },
    },
  ],
};

const REGISTRY = createM9ContentRegistry().withPacks(TEST_PACK);
const UNIVERSE: M9RuleReferenceUniverse = m9RuleReferenceUniverseFromRegistry(REGISTRY);

const ALL_CAPABILITIES: M9Capability[] = [...M9_RULE_CAPABILITIES];

function validRule(overrides: Partial<M9RuleDefinition> = {}): M9RuleDefinition {
  return {
    labelKey: 'm9.test.rule.label',
    descriptionKey: 'm9.test.rule.description',
    trigger: { kind: 'monthly' },
    appliesTo: 'living_characters',
    capabilities: ['read:frozen', 'write:traits', 'emit:events'],
    conditions: [],
    choices: [{
      choiceId: 'act',
      weights: { needBP: M9_MAX_WEIGHT_BP, costBP: 0 },
      effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-a' }],
    }],
    maxFiresPerWorld: 10,
    ...overrides,
  };
}

function codes(result: M9RuleValidationResult): string[] {
  return result.issues.map((issue) => issue.code);
}

function expectInvalid(result: M9RuleValidationResult, code: string): void {
  expect(result.ok).toBe(false);
  expect(codes(result)).toContain(code);
  for (const issue of result.issues) {
    expect(issue.message).toContain(`[${issue.code}]`);
  }
}

describe('M9 rule DSL reference universe (design §5.3–§5.4)', () => {
  it('collects every closed reference family from a pinned M9 registry', () => {
    expect([...UNIVERSE.traitIds].sort()).toEqual(['m9-test:trait-a', 'm9-test:trait-b']);
    expect([...UNIVERSE.meters.keys()].sort()).toEqual(['m9-test:meter-a', 'm9-test:meter-b']);
    expect(UNIVERSE.meters.get('m9-test:meter-a')).toEqual({
      meterId: 'm9-test:meter-a', min: 0, max: 10, initial: 3,
    });
    expect(UNIVERSE.bloodlineIds.has('shinobi-m5:bloodline-1')).toBe(true);
    expect([...UNIVERSE.bloodlineIds].length).toBe(4);
    expect(UNIVERSE.knowledgeIds.has('shinobi-m6:knowledge-01')).toBe(true);
    expect([...UNIVERSE.knowledgeIds].length).toBe(12);
    expect(UNIVERSE.officeIds.has('shinobi-m3:office-authority-s1')).toBe(true);
    expect([...UNIVERSE.officeIds].length).toBe(6);
    expect([...UNIVERSE.provinceIds].sort()).toEqual([
      'shinobi-m1:location-hidden-leaf', 'shinobi-m1:location-river-crossing', 'shinobi-m1:location-training-ground',
      'shinobi-m3:province-p4', 'shinobi-m3:province-p5', 'shinobi-m3:province-p6',
      'shinobi-m3:province-p7', 'shinobi-m3:province-p8',
    ]);
    expect(UNIVERSE.artifactIds.has('shinobi-m7:artifact-founder-seal')).toBe(true);
    expect([...UNIVERSE.artifactIds].length).toBe(8);
  });

  it('builds the same universe from raw definitions (package-validation surface)', () => {
    const fromDefinitions = m9RuleReferenceUniverseFromDefinitions(REGISTRY.definitions());
    expect([...fromDefinitions.traitIds].sort()).toEqual([...UNIVERSE.traitIds].sort());
    expect([...fromDefinitions.meters.keys()].sort()).toEqual([...UNIVERSE.meters.keys()].sort());
    expect([...fromDefinitions.provinceIds].sort()).toEqual([...UNIVERSE.provinceIds].sort());
    expect([...fromDefinitions.artifactIds].sort()).toEqual([...UNIVERSE.artifactIds].sort());
  });

  it('reads m9_rule records sorted by definition id', () => {
    const registryWithRules = REGISTRY.withPacks({
      id: 'm9-rules',
      version: '1.0.0',
      definitions: [
        { id: 'm9-rules:rule-zeta', kind: 'm9_rule', version: '1.0.0', data: validRule() },
        {
          id: 'm9-rules:rule-alpha',
          kind: 'm9_rule',
          version: '1.0.0',
          data: validRule({ labelKey: 'alpha.label' }),
        },
      ],
    });
    const rules = readM9RuleRecords(registryWithRules);
    expect(rules.map((record) => record.ruleId)).toEqual(['m9-rules:rule-alpha', 'm9-rules:rule-zeta']);
    expect(rules[0]!.definition.labelKey).toBe('alpha.label');
    expect(rules[1]!.definition.labelKey).toBe('m9.test.rule.label');
  });
});

describe('M9 rule definition validation: closed predicates', () => {
  const comparison = { op: 'gte', value: 1 } as const;
  const PREDICATES: readonly M9Predicate[] = [
    { kind: 'character.living' },
    { kind: 'character.controlled' },
    { kind: 'character.ageMonths', ...comparison },
    { kind: 'character.hasTrait', traitId: 'm9-test:trait-a' },
    { kind: 'character.hasBloodline', bloodlineId: 'shinobi-m5:bloodline-1' },
    { kind: 'character.carriesKnowledge', knowledgeId: 'shinobi-m6:knowledge-01' },
    { kind: 'character.holdsArtifact', artifactId: 'shinobi-m7:artifact-founder-seal' },
    { kind: 'character.holdsArtifact' },
    { kind: 'character.holdsOffice', officeId: 'shinobi-m3:office-authority-s1' },
    { kind: 'character.holdsOffice' },
    { kind: 'character.skillXp', skillId: 'ninjutsu', op: 'lt', value: 240 },
    { kind: 'character.meter', meterId: 'm9-test:meter-a', op: 'gte', value: 2 },
    { kind: 'character.hasAwakened' },
    { kind: 'character.inProvince', provinceId: 'shinobi-m1:location-hidden-leaf' },
    { kind: 'world.monthIndex', ...comparison },
    { kind: 'world.traitCount', traitId: 'm9-test:trait-a', ...comparison },
    { kind: 'rule.fires', ...comparison },
  ];

  it('accepts every one of the 15 predicate kinds (with and without negate)', () => {
    for (const predicate of PREDICATES) {
      const withCondition = validRule({
        capabilities: [...ALL_CAPABILITIES],
        conditions: [predicate],
      });
      expect(codes(validateM9RuleDefinition(withCondition, UNIVERSE)), JSON.stringify(predicate)).toEqual([]);
      const withNegate = validRule({
        capabilities: [...ALL_CAPABILITIES],
        conditions: [{ ...predicate, negate: true }],
      });
      expect(codes(validateM9RuleDefinition(withNegate, UNIVERSE)), JSON.stringify(predicate)).toEqual([]);
      const inWhenOnly = validRule({
        capabilities: [...ALL_CAPABILITIES],
        choices: [{
          choiceId: 'act',
          weights: { needBP: M9_MAX_WEIGHT_BP, costBP: 0 },
          when: [predicate],
          effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-a' }],
        }],
      });
      expect(codes(validateM9RuleDefinition(inWhenOnly, UNIVERSE)), JSON.stringify(predicate)).toEqual([]);
    }
  });

  it('accepts all six comparison operators and both value bounds', () => {
    for (const op of ['gte', 'lte', 'gt', 'lt', 'eq', 'neq'] as const) {
      expect(validateM9RuleDefinition(validRule({
        capabilities: [...ALL_CAPABILITIES],
        conditions: [{ kind: 'world.monthIndex', op, value: 0 }],
      }), UNIVERSE).ok).toBe(true);
    }
    for (const value of [M9_RULE_PREDICATE_VALUE_MIN, M9_RULE_PREDICATE_VALUE_MAX]) {
      expect(validateM9RuleDefinition(validRule({
        capabilities: [...ALL_CAPABILITIES],
        conditions: [{ kind: 'rule.fires', op: 'eq', value }],
      }), UNIVERSE).ok).toBe(true);
    }
  });

  it.each([
    ['unknown kind', { kind: 'character.unknown' }, 'MOD_PREDICATE_INVALID'],
    ['unknown operator', { kind: 'world.monthIndex', op: 'between', value: 1 }, 'MOD_PREDICATE_INVALID'],
    ['missing operator', { kind: 'world.monthIndex', value: 1 }, 'MOD_PREDICATE_INVALID'],
    ['non-integer value', { kind: 'world.monthIndex', op: 'gte', value: 1.5 }, 'MOD_PREDICATE_INVALID'],
    ['value below min', { kind: 'world.monthIndex', op: 'gte', value: M9_RULE_PREDICATE_VALUE_MIN - 1 }, 'MOD_PREDICATE_INVALID'],
    ['value above max', { kind: 'world.monthIndex', op: 'gte', value: M9_RULE_PREDICATE_VALUE_MAX + 1 }, 'MOD_PREDICATE_INVALID'],
    ['extra predicate key', { kind: 'character.living', extra: true }, 'MOD_PREDICATE_INVALID'],
    ['negate false', { kind: 'character.living', negate: false }, 'MOD_PREDICATE_INVALID'],
    ['bad traitId syntax', { kind: 'character.hasTrait', traitId: 'Trait' }, 'MOD_PREDICATE_INVALID'],
    ['missing skillId', { kind: 'character.skillXp', op: 'gte', value: 1 }, 'MOD_PREDICATE_INVALID'],
    ['empty skillId', { kind: 'character.skillXp', skillId: '', op: 'gte', value: 1 }, 'MOD_PREDICATE_INVALID'],
    ['missing bloodlineId', { kind: 'character.hasBloodline' }, 'MOD_PREDICATE_INVALID'],
    ['missing knowledgeId', { kind: 'character.carriesKnowledge' }, 'MOD_PREDICATE_INVALID'],
    ['missing meterId', { kind: 'character.meter', op: 'gte', value: 1 }, 'MOD_PREDICATE_INVALID'],
    ['missing provinceId', { kind: 'character.inProvince' }, 'MOD_PREDICATE_INVALID'],
    ['missing world.traitCount traitId', { kind: 'world.traitCount', op: 'gte', value: 1 }, 'MOD_PREDICATE_INVALID'],
    ['non-object predicate', 'character.living', 'MOD_PREDICATE_INVALID'],
  ])('rejects %s with %s', (_label, predicate, code) => {
    const result = validateM9RuleDefinition(validRule({
      capabilities: [...ALL_CAPABILITIES],
      conditions: [predicate as M9Predicate],
    }), UNIVERSE);
    expect(codes(result)).toEqual([code]);
    expectInvalid(result, code);
  });

  it.each([
    ['traitId', { kind: 'character.hasTrait', traitId: 'm9-test:trait-missing' }],
    ['bloodlineId', { kind: 'character.hasBloodline', bloodlineId: 'shinobi-m5:bloodline-99' }],
    ['knowledgeId', { kind: 'character.carriesKnowledge', knowledgeId: 'shinobi-m6:knowledge-99' }],
    ['artifactId', { kind: 'character.holdsArtifact', artifactId: 'shinobi-m7:artifact-missing' }],
    ['officeId', { kind: 'character.holdsOffice', officeId: 'shinobi-m3:office-authority-s9' }],
    ['meterId', { kind: 'character.meter', meterId: 'm9-test:meter-missing', op: 'gte', value: 1 }],
    ['provinceId', { kind: 'character.inProvince', provinceId: 'shinobi-m3:province-p9' }],
    ['world.traitCount traitId', { kind: 'world.traitCount', traitId: 'm9-test:trait-missing', op: 'gte', value: 1 }],
  ])('rejects unresolved %s with MOD_PREDICATE_REFERENCE', (_label, predicate) => {
    const result = validateM9RuleDefinition(validRule({
      capabilities: [...ALL_CAPABILITIES],
      conditions: [predicate as M9Predicate],
    }), UNIVERSE);
    expect(codes(result)).toEqual(['MOD_PREDICATE_REFERENCE']);
    expectInvalid(result, 'MOD_PREDICATE_REFERENCE');
  });
});

describe('M9 rule definition validation: closed effects and capabilities (design §5.4)', () => {
  it('accepts the three effect kinds and all four capabilities', () => {
    expect(validateM9RuleDefinition(validRule({
      capabilities: ['write:traits', 'write:meters', 'emit:events'],
      choices: [
        {
          choiceId: 'traits',
          weights: { needBP: 5_000, costBP: 5_000 },
          effects: [
            { kind: 'trait.add', traitId: 'm9-test:trait-a' },
            { kind: 'trait.remove', traitId: 'm9-test:trait-b' },
          ],
        },
        {
          choiceId: 'meters',
          weights: { needBP: 5_000, costBP: 5_000 },
          effects: [{ kind: 'meter.add', meterId: 'm9-test:meter-a', delta: -1_000 }],
        },
      ],
    }), UNIVERSE).ok).toBe(true);
  });

  it.each([
    ['unknown effect kind', { kind: 'trait.set', traitId: 'm9-test:trait-a' }, 'MOD_EFFECT_INVALID'],
    ['extra effect key', { kind: 'trait.add', traitId: 'm9-test:trait-a', extra: 1 }, 'MOD_EFFECT_INVALID'],
    ['missing traitId', { kind: 'trait.add' }, 'MOD_EFFECT_INVALID'],
    ['bad traitId syntax', { kind: 'trait.remove', traitId: 'Nope' }, 'MOD_EFFECT_INVALID'],
    ['missing meterId', { kind: 'meter.add', delta: 1 }, 'MOD_EFFECT_INVALID'],
    ['non-integer delta', { kind: 'meter.add', meterId: 'm9-test:meter-a', delta: 1.5 }, 'MOD_EFFECT_INVALID'],
    ['delta above max', { kind: 'meter.add', meterId: 'm9-test:meter-a', delta: M9_MAX_METER_BOUND + 1 }, 'MOD_EFFECT_INVALID'],
    ['delta below min', { kind: 'meter.add', meterId: 'm9-test:meter-a', delta: -M9_MAX_METER_BOUND - 1 }, 'MOD_EFFECT_INVALID'],
    ['non-object effect', 'trait.add', 'MOD_EFFECT_INVALID'],
  ])('rejects %s with %s', (_label, effect, code) => {
    const result = validateM9RuleDefinition(validRule({
      capabilities: ['write:traits', 'write:meters', 'emit:events'],
      choices: [{
        choiceId: 'act',
        weights: { needBP: M9_MAX_WEIGHT_BP, costBP: 0 },
        effects: [effect as M9Effect],
      }],
    }), UNIVERSE);
    expect(codes(result)).toEqual([code]);
    expectInvalid(result, code);
  });

  it.each([
    ['trait.add traitId', { kind: 'trait.add', traitId: 'm9-test:trait-missing' }],
    ['trait.remove traitId', { kind: 'trait.remove', traitId: 'm9-test:trait-missing' }],
    ['meter.add meterId', { kind: 'meter.add', meterId: 'm9-test:meter-missing', delta: 1 }],
  ])('rejects unresolved %s with MOD_EFFECT_REFERENCE', (_label, effect) => {
    const result = validateM9RuleDefinition(validRule({
      capabilities: ['write:traits', 'write:meters', 'emit:events'],
      choices: [{
        choiceId: 'act',
        weights: { needBP: M9_MAX_WEIGHT_BP, costBP: 0 },
        effects: [effect as M9Effect],
      }],
    }), UNIVERSE);
    expect(codes(result)).toEqual(['MOD_EFFECT_REFERENCE']);
    expectInvalid(result, 'MOD_EFFECT_REFERENCE');
  });

  it('enforces capability coverage from actual use and rejects unknown capabilities', () => {
    const noRead = validRule({
      capabilities: ['emit:events'],
      conditions: [{ kind: 'character.living' }],
    });
    expect(codes(validateM9RuleDefinition(noRead, UNIVERSE))).toContain('MOD_CAPABILITY_MISSING');

    const whenNeedsRead = validRule({
      capabilities: ['write:traits', 'emit:events'],
      choices: [{
        choiceId: 'act',
        weights: { needBP: M9_MAX_WEIGHT_BP, costBP: 0 },
        when: [{ kind: 'character.living' }],
        effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-a' }],
      }],
    });
    expect(codes(validateM9RuleDefinition(whenNeedsRead, UNIVERSE))).toEqual(['MOD_CAPABILITY_MISSING']);

    const noWriteTraits = validRule({ capabilities: ['emit:events'] });
    expect(codes(validateM9RuleDefinition(noWriteTraits, UNIVERSE))).toEqual(['MOD_CAPABILITY_MISSING']);

    const noWriteMeters = validRule({
      capabilities: ['emit:events'],
      choices: [{
        choiceId: 'act',
        weights: { needBP: M9_MAX_WEIGHT_BP, costBP: 0 },
        effects: [{ kind: 'meter.add', meterId: 'm9-test:meter-a', delta: 1 }],
      }],
    });
    expect(codes(validateM9RuleDefinition(noWriteMeters, UNIVERSE))).toEqual(['MOD_CAPABILITY_MISSING']);

    const noEmit = validRule({ capabilities: ['write:traits'] });
    expect(codes(validateM9RuleDefinition(noEmit, UNIVERSE))).toEqual(['MOD_CAPABILITY_MISSING']);

    const emptyCapabilities = validRule({ capabilities: [] });
    expect(codes(validateM9RuleDefinition(emptyCapabilities, UNIVERSE))).toEqual(['MOD_CAPABILITY_MISSING']);

    const unknown = validRule({
      capabilities: [...ALL_CAPABILITIES, 'write:all' as M9Capability],
    });
    expect(codes(validateM9RuleDefinition(unknown, UNIVERSE))).toEqual(['MOD_CAPABILITY_UNKNOWN']);

    const duplicate = validRule({
      capabilities: ['read:frozen', 'write:traits', 'write:traits', 'emit:events'],
    });
    expect(codes(validateM9RuleDefinition(duplicate, UNIVERSE))).toEqual(['MOD_RULE_INVALID']);

    // Declaring capabilities beyond actual use is allowed (not fragile).
    const extra = validRule({ capabilities: [...ALL_CAPABILITIES] });
    expect(validateM9RuleDefinition(extra, UNIVERSE).ok).toBe(true);
  });
});

describe('M9 rule definition validation: rule shape, weights, costs and bounds', () => {
  it('rejects a non-object definition and unknown top-level keys', () => {
    expectInvalid(validateM9RuleDefinition(null, UNIVERSE), 'MOD_RULE_INVALID');
    expectInvalid(validateM9RuleDefinition([], UNIVERSE), 'MOD_RULE_INVALID');
    expectInvalid(validateM9RuleDefinition({ ...validRule(), extra: true }, UNIVERSE), 'MOD_RULE_INVALID');
  });

  it.each([
    ['labelKey empty', { labelKey: '' }],
    ['labelKey too long', { labelKey: 'k'.repeat(M9_MAX_LABEL_KEY_LENGTH + 1) }],
    ['labelKey wrong type', { labelKey: 7 }],
    ['descriptionKey empty', { descriptionKey: '' }],
    ['descriptionKey too long', { descriptionKey: 'd'.repeat(M9_MAX_LABEL_KEY_LENGTH + 1) }],
    ['trigger unknown kind', { trigger: { kind: 'daily' } }],
    ['trigger extra field', { trigger: { kind: 'monthly', extra: true } }],
    ['event trigger no types', { trigger: { kind: 'event', eventTypes: [] } }],
    ['event trigger too many types', { trigger: { kind: 'event', eventTypes: ['character_born', 'character_died', 'controlled_character_changed', 'breakthrough_achieved', 'historical_start_selected'].slice(0, M9_MAX_TRIGGER_EVENT_TYPES + 1) } }],
    ['event trigger duplicate types', { trigger: { kind: 'event', eventTypes: ['character_born', 'character_born'] } }],
    ['event trigger unknown type', { trigger: { kind: 'event', eventTypes: ['character_married'] } }],
    ['appliesTo unknown', { appliesTo: 'everyone' }],
    ['conditions not array', { conditions: 'none' }],
    ['conditions over cap', { conditions: Array.from({ length: M9_MAX_CONDITIONS_PER_RULE + 1 }, () => ({ kind: 'character.living' as const })) }],
    ['needMeterId bad syntax', { needMeterId: 'Meter' }],
    ['choices empty', { choices: [] }],
    ['choices over cap', { choices: Array.from({ length: M9_MAX_CHOICES_PER_RULE + 1 }, (_, index) => ({ choiceId: `c${index}`, weights: { needBP: M9_MAX_WEIGHT_BP, costBP: 0 }, effects: [{ kind: 'trait.add' as const, traitId: 'm9-test:trait-a' }] })) }],
    ['choices not array', { choices: null }],
    ['all choices without effects', { choices: [{ choiceId: 'defer', weights: { needBP: M9_MAX_WEIGHT_BP, costBP: 0 }, effects: [] }] }],
    ['duplicate choice ids', { choices: [
      { choiceId: 'act', weights: { needBP: M9_MAX_WEIGHT_BP, costBP: 0 }, effects: [{ kind: 'trait.add' as const, traitId: 'm9-test:trait-a' }] },
      { choiceId: 'act', weights: { needBP: 0, costBP: M9_MAX_WEIGHT_BP }, effects: [] },
    ] }],
    ['choice id bad pattern', { choices: [{ choiceId: 'Act', weights: { needBP: M9_MAX_WEIGHT_BP, costBP: 0 }, effects: [{ kind: 'trait.add' as const, traitId: 'm9-test:trait-a' }] }] }],
    ['choice extra field', { choices: [{ choiceId: 'act', weights: { needBP: M9_MAX_WEIGHT_BP, costBP: 0 }, effects: [{ kind: 'trait.add' as const, traitId: 'm9-test:trait-a' }], extra: 1 }] }],
    ['weights sum 9999', { choices: [{ choiceId: 'act', weights: { needBP: 9_999, costBP: 0 }, effects: [{ kind: 'trait.add' as const, traitId: 'm9-test:trait-a' }] }] }],
    ['weights sum 10001', { choices: [{ choiceId: 'act', weights: { needBP: 10_001, costBP: 0 }, effects: [{ kind: 'trait.add' as const, traitId: 'm9-test:trait-a' }] }] }],
    ['weights negative', { choices: [{ choiceId: 'act', weights: { needBP: -1, costBP: 10_001 }, effects: [{ kind: 'trait.add' as const, traitId: 'm9-test:trait-a' }] }] }],
    ['weights over max', { choices: [{ choiceId: 'act', weights: { needBP: 10_001, costBP: 0 }, effects: [{ kind: 'trait.add' as const, traitId: 'm9-test:trait-a' }] }] }],
    ['weights non-integer', { choices: [{ choiceId: 'act', weights: { needBP: 9_999.5, costBP: 0.5 }, effects: [{ kind: 'trait.add' as const, traitId: 'm9-test:trait-a' }] }] }],
    ['weights missing field', { choices: [{ choiceId: 'act', weights: { needBP: 10_000 }, effects: [{ kind: 'trait.add' as const, traitId: 'm9-test:trait-a' }] }] }],
    ['weights extra field', { choices: [{ choiceId: 'act', weights: { needBP: 10_000, costBP: 0, extra: 0 }, effects: [{ kind: 'trait.add' as const, traitId: 'm9-test:trait-a' }] }] }],
    ['cost over cap', { choices: [{ choiceId: 'act', weights: { needBP: 10_000, costBP: 0 }, cost: [
      { meterId: 'm9-test:meter-a', amount: 1 },
      { meterId: 'm9-test:meter-b', amount: 1 },
      { meterId: 'm9-test:meter-a', amount: 1 },
    ], effects: [{ kind: 'trait.add' as const, traitId: 'm9-test:trait-a' }] }] }],
    ['cost duplicate meter', { choices: [{ choiceId: 'act', weights: { needBP: 10_000, costBP: 0 }, cost: [
      { meterId: 'm9-test:meter-a', amount: 1 },
      { meterId: 'm9-test:meter-a', amount: 2 },
    ], effects: [{ kind: 'trait.add' as const, traitId: 'm9-test:trait-a' }] }] }],
    ['cost amount zero', { choices: [{ choiceId: 'act', weights: { needBP: 10_000, costBP: 0 }, cost: [{ meterId: 'm9-test:meter-a', amount: 0 }], effects: [{ kind: 'trait.add' as const, traitId: 'm9-test:trait-a' }] }] }],
    ['cost amount over bound', { choices: [{ choiceId: 'act', weights: { needBP: 10_000, costBP: 0 }, cost: [{ meterId: 'm9-test:meter-a', amount: M9_MAX_METER_BOUND + 1 }], effects: [{ kind: 'trait.add' as const, traitId: 'm9-test:trait-a' }] }] }],
    ['cost amount non-integer', { choices: [{ choiceId: 'act', weights: { needBP: 10_000, costBP: 0 }, cost: [{ meterId: 'm9-test:meter-a', amount: 0.5 }], effects: [{ kind: 'trait.add' as const, traitId: 'm9-test:trait-a' }] }] }],
    ['cost extra field', { choices: [{ choiceId: 'act', weights: { needBP: 10_000, costBP: 0 }, cost: [{ meterId: 'm9-test:meter-a', amount: 1, extra: 1 }], effects: [{ kind: 'trait.add' as const, traitId: 'm9-test:trait-a' }] }] }],
    ['when over cap', { choices: [{ choiceId: 'act', weights: { needBP: 10_000, costBP: 0 }, when: Array.from({ length: M9_MAX_CHOICE_WHEN + 1 }, () => ({ kind: 'character.living' as const })), effects: [{ kind: 'trait.add' as const, traitId: 'm9-test:trait-a' }] }] }],
    ['effects over cap', { choices: [{ choiceId: 'act', weights: { needBP: 10_000, costBP: 0 }, effects: Array.from({ length: M9_MAX_EFFECTS_PER_CHOICE + 1 }, () => ({ kind: 'trait.add' as const, traitId: 'm9-test:trait-a' })) }] }],
    ['effects missing', { choices: [{ choiceId: 'act', weights: { needBP: 10_000, costBP: 0 } }] }],
    ['maxFiresPerWorld zero', { maxFiresPerWorld: 0 }],
    ['maxFiresPerWorld over max', { maxFiresPerWorld: M9_MAX_FIRES_PER_WORLD + 1 }],
    ['maxFiresPerWorld non-integer', { maxFiresPerWorld: 1.5 }],
    ['maxFiresPerWorld missing', { maxFiresPerWorld: undefined }],
  ])('rejects %s with MOD_RULE_INVALID', (_label, overrides) => {
    const base = validRule() as Record<string, unknown>;
    const candidate: Record<string, unknown> = { ...base, ...overrides };
    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) delete candidate[key];
    }
    const result = validateM9RuleDefinition(candidate, UNIVERSE);
    expect(codes(result)).toEqual(['MOD_RULE_INVALID']);
    expectInvalid(result, 'MOD_RULE_INVALID');
  });

  it('rejects unresolved needMeterId and cost meters with MOD_EFFECT_REFERENCE', () => {
    const needMeter = validateM9RuleDefinition(validRule({ needMeterId: 'm9-test:meter-missing' }), UNIVERSE);
    expect(codes(needMeter)).toEqual(['MOD_EFFECT_REFERENCE']);
    const costMeter = validateM9RuleDefinition(validRule({
      choices: [{
        choiceId: 'act',
        weights: { needBP: M9_MAX_WEIGHT_BP, costBP: 0 },
        cost: [{ meterId: 'm9-test:meter-missing', amount: 1 }],
        effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-a' }],
      }],
    }), UNIVERSE);
    expect(codes(costMeter)).toEqual(['MOD_EFFECT_REFERENCE']);
  });

  it('validates a rule set and prefixes issues with the rule id', () => {
    const good = { ruleId: 'm9-test:rule-good', definition: validRule() };
    const bad = {
      ruleId: 'm9-test:rule-bad',
      definition: validRule({ capabilities: ['emit:events'] }),
    };
    expect(validateM9RuleSet([good], UNIVERSE).ok).toBe(true);
    const result = validateM9RuleSet([good, bad], UNIVERSE);
    expect(result.ok).toBe(false);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]!.code).toBe('MOD_CAPABILITY_MISSING');
    expect(result.issues[0]!.path[0]).toBe('m9-test:rule-bad');
    expect(result.issues[0]!.message).toContain('[MOD_CAPABILITY_MISSING]');
  });

  it('pins the cost bound constant from the C1 contract', () => {
    expect(M9_MAX_COSTS_PER_CHOICE).toBe(2);
    expect(M9_MAX_WEIGHT_BP).toBe(10_000);
  });
});
