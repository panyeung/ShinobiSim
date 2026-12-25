import { describe, expect, it } from 'vitest';

import type { M9RulesState } from '../../../src/simulation/core/m9Types';
import type { ContentPack } from '../../../src/simulation/core/registry';
import { createM9ContentRegistry } from '../../../src/simulation/core/m9Content';
import {
  applyRuleChoiceEffects,
  effectiveMeterValue,
  readM9RuleMeterDefinitions,
  type M9RuleEffectsResult,
  type M9RuleMeterDefinition,
} from '../../../src/simulation/rules/effects';
import type { M9Cost, M9Effect } from '../../../src/simulation/rules/types';

const CHAR_A = 'character_0001';
const CHAR_B = 'character_0002';

const METERS: ReadonlyMap<string, M9RuleMeterDefinition> = new Map([
  ['m9-test:meter-a', { meterId: 'm9-test:meter-a', min: 0, max: 10, initial: 3 }],
  ['m9-test:meter-b', { meterId: 'm9-test:meter-b', min: 0, max: 1_000, initial: 1_000 }],
  ['m9-test:meter-c', { meterId: 'm9-test:meter-c', min: 5, max: 5, initial: 5 }],
]);

function emptyRules(): M9RulesState {
  return { traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} };
}

function ok(result: M9RuleEffectsResult) {
  if (!result.ok) throw new Error(`expected ok, got ${result.code}: ${result.message}`);
  return result.outcomes;
}

function rejected(result: M9RuleEffectsResult) {
  if (result.ok) throw new Error('expected rejection');
  return result;
}

describe('M9 lazy meter reads (design §4.1, §5.4)', () => {
  it('reads stored ?? initial including stored zero', () => {
    const meter = METERS.get('m9-test:meter-a')!;
    const rules = emptyRules();
    expect(effectiveMeterValue(rules, CHAR_A, meter)).toBe(3);
    rules.metersByCharacterId[CHAR_A] = { 'm9-test:meter-a': 0 };
    expect(effectiveMeterValue(rules, CHAR_A, meter)).toBe(0);
    rules.metersByCharacterId[CHAR_A] = { 'm9-test:meter-a': 7 };
    expect(effectiveMeterValue(rules, CHAR_A, meter)).toBe(7);
  });

  it('is not fooled by Object.prototype keys when the character has no record', () => {
    const meter = METERS.get('m9-test:meter-a')!;
    const rules = emptyRules();
    rules.metersByCharacterId[CHAR_A] = {};
    expect(effectiveMeterValue(rules, 'toString', meter)).toBe(3);
    expect(effectiveMeterValue(rules, CHAR_A, meter)).toBe(3);
  });
});

describe('M9 effect semantics: trait.add / trait.remove', () => {
  it('trait.add adds a sorted unique trait and is idempotent', () => {
    const rules = emptyRules();
    rules.traitIdsByCharacterId[CHAR_A] = ['m9-test:trait-b', 'm9-test:trait-d'];
    const outcomes = ok(applyRuleChoiceEffects({
      rules,
      meters: METERS,
      characterId: CHAR_A,
      cost: [],
      effects: [
        { kind: 'trait.add', traitId: 'm9-test:trait-c' },
        { kind: 'trait.add', traitId: 'm9-test:trait-b' },
      ],
    }));
    expect(rules.traitIdsByCharacterId[CHAR_A]).toEqual([
      'm9-test:trait-b', 'm9-test:trait-c', 'm9-test:trait-d',
    ]);
    expect(outcomes.traitsAdded).toEqual(['m9-test:trait-c']);
    expect(outcomes.traitsRemoved).toEqual([]);

    // Second application of the same trait is a no-op and records nothing.
    const repeat = ok(applyRuleChoiceEffects({
      rules,
      meters: METERS,
      characterId: CHAR_A,
      cost: [],
      effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-c' }],
    }));
    expect(repeat.traitsAdded).toEqual([]);
    expect(rules.traitIdsByCharacterId[CHAR_A]).toEqual([
      'm9-test:trait-b', 'm9-test:trait-c', 'm9-test:trait-d',
    ]);
  });

  it('trait.remove removes when present, no-ops when absent and deletes an empty key', () => {
    const rules = emptyRules();
    rules.traitIdsByCharacterId[CHAR_A] = ['m9-test:trait-a'];
    const removed = ok(applyRuleChoiceEffects({
      rules,
      meters: METERS,
      characterId: CHAR_A,
      cost: [],
      effects: [
        { kind: 'trait.remove', traitId: 'm9-test:trait-missing' },
        { kind: 'trait.remove', traitId: 'm9-test:trait-a' },
      ],
    }));
    expect(removed.traitsRemoved).toEqual(['m9-test:trait-a']);
    expect(removed.traitsAdded).toEqual([]);
    // An empty trait array would violate I-31 (1..8 entries), so the key is deleted.
    expect(Object.hasOwn(rules.traitIdsByCharacterId, CHAR_A)).toBe(false);

    const noop = ok(applyRuleChoiceEffects({
      rules,
      meters: METERS,
      characterId: CHAR_A,
      cost: [],
      effects: [{ kind: 'trait.remove', traitId: 'm9-test:trait-a' }],
    }));
    expect(noop.traitsRemoved).toEqual([]);
    expect(Object.hasOwn(rules.traitIdsByCharacterId, CHAR_A)).toBe(false);
  });

  it('keeps the trait list sorted when removing a middle element', () => {
    const rules = emptyRules();
    rules.traitIdsByCharacterId[CHAR_A] = [
      'm9-test:trait-a', 'm9-test:trait-b', 'm9-test:trait-c',
    ];
    ok(applyRuleChoiceEffects({
      rules,
      meters: METERS,
      characterId: CHAR_A,
      cost: [],
      effects: [{ kind: 'trait.remove', traitId: 'm9-test:trait-b' }],
    }));
    expect(rules.traitIdsByCharacterId[CHAR_A]).toEqual(['m9-test:trait-a', 'm9-test:trait-c']);
  });

  it('rejects a 9th distinct trait with RULE_STATE_LIMIT and leaves the slice untouched', () => {
    const rules = emptyRules();
    const eight = Array.from({ length: 8 }, (_, index) => `m9-test:trait-${index + 1}`);
    rules.traitIdsByCharacterId[CHAR_A] = [...eight];
    const before = structuredClone(rules);
    const result = rejected(applyRuleChoiceEffects({
      rules,
      meters: METERS,
      characterId: CHAR_A,
      cost: [],
      effects: [
        { kind: 'trait.remove', traitId: 'm9-test:trait-1' },
        { kind: 'trait.add', traitId: 'm9-test:trait-9' },
        { kind: 'trait.add', traitId: 'm9-test:trait-10' },
      ],
    }));
    expect(result.code).toBe('RULE_STATE_LIMIT');
    expect(result.message).toContain('[RULE_STATE_LIMIT]');
    // Atomic per fire: the earlier remove/add is rolled back too.
    expect(rules).toEqual(before);
  });

  it('allows an 8th distinct trait and re-adding an existing trait at 8', () => {
    const rules = emptyRules();
    rules.traitIdsByCharacterId[CHAR_A] = Array.from({ length: 7 }, (_, index) => `m9-test:trait-${index + 1}`);
    ok(applyRuleChoiceEffects({
      rules,
      meters: METERS,
      characterId: CHAR_A,
      cost: [],
      effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-8' }],
    }));
    expect(rules.traitIdsByCharacterId[CHAR_A]).toHaveLength(8);
    const repeat = ok(applyRuleChoiceEffects({
      rules,
      meters: METERS,
      characterId: CHAR_A,
      cost: [],
      effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-8' }],
    }));
    expect(repeat.traitsAdded).toEqual([]);
    expect(rules.traitIdsByCharacterId[CHAR_A]).toHaveLength(8);
  });
});

describe('M9 effect semantics: meter.add and costs (design §5.4, §5.5)', () => {
  it('clamps meter.add to the definition bounds and reads the lazy initial value', () => {
    const rules = emptyRules();
    ok(applyRuleChoiceEffects({
      rules,
      meters: METERS,
      characterId: CHAR_A,
      cost: [],
      effects: [{ kind: 'meter.add', meterId: 'm9-test:meter-a', delta: 100 }],
    }));
    expect(rules.metersByCharacterId[CHAR_A]).toEqual({ 'm9-test:meter-a': 10 });

    const low = ok(applyRuleChoiceEffects({
      rules,
      meters: METERS,
      characterId: CHAR_A,
      cost: [],
      effects: [{ kind: 'meter.add', meterId: 'm9-test:meter-a', delta: -1_000 }],
    }));
    expect(rules.metersByCharacterId[CHAR_A]?.['m9-test:meter-a']).toBe(0);
    expect(low.meterChanges).toEqual([{ meterId: 'm9-test:meter-a', before: 10, after: 0 }]);

    const zeroRange = ok(applyRuleChoiceEffects({
      rules,
      meters: METERS,
      characterId: CHAR_B,
      cost: [],
      effects: [{ kind: 'meter.add', meterId: 'm9-test:meter-c', delta: 5 }],
    }));
    expect(rules.metersByCharacterId[CHAR_B]?.['m9-test:meter-c']).toBe(5);
    expect(zeroRange.meterChanges).toEqual([]);
  });

  it('still stores a meter whose after equals initial (delta 0)', () => {
    const rules = emptyRules();
    const outcomes = ok(applyRuleChoiceEffects({
      rules,
      meters: METERS,
      characterId: CHAR_A,
      cost: [],
      effects: [{ kind: 'meter.add', meterId: 'm9-test:meter-a', delta: 0 }],
    }));
    expect(rules.metersByCharacterId[CHAR_A]).toEqual({ 'm9-test:meter-a': 3 });
    expect(outcomes.meterChanges).toEqual([]);
  });

  it('applies costs before effects, clamps like meter.add and aggregates meterChanges by id', () => {
    const rules = emptyRules();
    const costs: M9Cost[] = [{ meterId: 'm9-test:meter-a', amount: 2 }];
    const effects: M9Effect[] = [
      { kind: 'meter.add', meterId: 'm9-test:meter-a', delta: -1 },
      { kind: 'trait.add', traitId: 'm9-test:trait-a' },
      { kind: 'meter.add', meterId: 'm9-test:meter-b', delta: -50 },
    ];
    const outcomes = ok(applyRuleChoiceEffects({
      rules,
      meters: METERS,
      characterId: CHAR_A,
      cost: costs,
      effects,
    }));
    // meter-a: initial 3 - cost 2 = 1, then effect -1 = 0.
    // meter-b: initial 1000 - 50 = 950.
    expect(rules.metersByCharacterId[CHAR_A]).toEqual({
      'm9-test:meter-a': 0,
      'm9-test:meter-b': 950,
    });
    expect(rules.traitIdsByCharacterId[CHAR_A]).toEqual(['m9-test:trait-a']);
    expect(outcomes.meterChanges).toEqual([
      { meterId: 'm9-test:meter-a', before: 3, after: 0 },
      { meterId: 'm9-test:meter-b', before: 1_000, after: 950 },
    ]);
    expect(outcomes.traitsAdded).toEqual(['m9-test:trait-a']);
  });

  it('omits a meter from meterChanges when cost and effect net back to the start value', () => {
    const rules = emptyRules();
    const outcomes = ok(applyRuleChoiceEffects({
      rules,
      meters: METERS,
      characterId: CHAR_A,
      cost: [{ meterId: 'm9-test:meter-a', amount: 2 }],
      effects: [{ kind: 'meter.add', meterId: 'm9-test:meter-a', delta: 2 }],
    }));
    expect(rules.metersByCharacterId[CHAR_A]?.['m9-test:meter-a']).toBe(3);
    expect(outcomes.meterChanges).toEqual([]);
  });

  it('rejects a 9th distinct meter with RULE_STATE_LIMIT and stays atomic', () => {
    const rules = emptyRules();
    const eight: Record<string, number> = {};
    for (let index = 1; index <= 8; index += 1) eight[`m9-test:meter-${index}`] = 1;
    rules.metersByCharacterId[CHAR_A] = eight;
    const before = structuredClone(rules);
    const result = rejected(applyRuleChoiceEffects({
      rules,
      meters: METERS,
      characterId: CHAR_A,
      cost: [],
      effects: [
        { kind: 'trait.add', traitId: 'm9-test:trait-a' },
        { kind: 'meter.add', meterId: 'm9-test:meter-a', delta: 1 },
      ],
    }));
    expect(result.code).toBe('RULE_STATE_LIMIT');
    expect(result.message).toContain('[RULE_STATE_LIMIT]');
    expect(rules).toEqual(before);
  });

  it('allows writing an existing meter when the character already has 8 meters', () => {
    const rules = emptyRules();
    const eight: Record<string, number> = {};
    for (let index = 1; index <= 8; index += 1) eight[`m9-test:meter-${index}`] = 1;
    eight['m9-test:meter-a'] = 1;
    rules.metersByCharacterId[CHAR_A] = eight;
    const outcomes = ok(applyRuleChoiceEffects({
      rules,
      meters: METERS,
      characterId: CHAR_A,
      cost: [],
      effects: [{ kind: 'meter.add', meterId: 'm9-test:meter-a', delta: 2 }],
    }));
    expect(rules.metersByCharacterId[CHAR_A]?.['m9-test:meter-a']).toBe(3);
    expect(outcomes.meterChanges).toEqual([{ meterId: 'm9-test:meter-a', before: 1, after: 3 }]);
  });

  it('ignores effects on an undefined meter definition without corrupting state', () => {
    const rules = emptyRules();
    const outcomes = ok(applyRuleChoiceEffects({
      rules,
      meters: METERS,
      characterId: CHAR_A,
      cost: [],
      effects: [{ kind: 'meter.add', meterId: 'm9-test:meter-unknown', delta: 1 }],
    }));
    expect(rules.metersByCharacterId[CHAR_A]).toBeUndefined();
    expect(outcomes.meterChanges).toEqual([]);
  });
});

describe('M9 meter definition projection from a registry', () => {
  const PACK: ContentPack = {
    id: 'm9-test',
    version: '1.0.0',
    definitions: [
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
        data: { labelKey: 'meter.b', min: 2, max: 8, initial: 5 },
      },
      { id: 'm9-test:trait-a', kind: 'm9_trait', version: '1.0.0', data: { labelKey: 'trait.a' } },
    ],
  };

  it('reads the m9_meter definitions and ignores other kinds', () => {
    const registry = createM9ContentRegistry().withPacks(PACK);
    const meters = readM9RuleMeterDefinitions(registry);
    expect([...meters.keys()].sort()).toEqual(['m9-test:meter-a', 'm9-test:meter-b']);
    expect(meters.get('m9-test:meter-b')).toEqual({
      meterId: 'm9-test:meter-b', min: 2, max: 8, initial: 5,
    });
  });

  it('throws on an invalid m9_meter definition', () => {
    const registry = createM9ContentRegistry().withPacks({
      id: 'm9-bad',
      version: '1.0.0',
      definitions: [{
        id: 'm9-bad:meter-bad',
        kind: 'm9_meter',
        version: '1.0.0',
        data: { labelKey: 'bad', min: 5, max: 1, initial: 3 },
      }],
    });
    expect(() => readM9RuleMeterDefinitions(registry)).toThrow();
  });
});
