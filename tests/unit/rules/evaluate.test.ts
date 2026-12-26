import { describe, expect, it } from 'vitest';

import { createM9ContentRegistry } from '../../../src/simulation/core/m9Content';
import {
  M9_NEED_FACTOR_DEFAULT_BP,
  type M9Predicate,
  type M9RuleDefinition,
} from '../../../src/simulation/rules/types';
import {
  applyRuleChoiceEffects,
  type M9RuleMeterDefinition,
  type M9RuleContentRegistryView,
} from '../../../src/simulation/rules/effects';
import {
  createRuleStepCounter,
  evaluateRule,
  evaluateRulePredicate,
  resolveProvinceIdFromRegistry,
  selectEligibleCharacters,
  triggerMatches,
  type M9RuleArtifactView,
  type M9RuleCharacterView,
  type M9RuleEvaluationContext,
  type M9RuleStateProjection,
} from '../../../src/simulation/rules/evaluate';
import type { M9RuleRecord } from '../../../src/simulation/rules/validate';

const CHAR_A = 'character_0001';
const CHAR_B = 'character_0002';

const METER_A: M9RuleMeterDefinition = { meterId: 'm9-test:meter-a', min: 0, max: 10, initial: 3 };
const METER_B: M9RuleMeterDefinition = { meterId: 'm9-test:meter-b', min: 0, max: 1_000, initial: 1_000 };
const METERS: ReadonlyMap<string, M9RuleMeterDefinition> = new Map([
  [METER_A.meterId, METER_A],
  [METER_B.meterId, METER_B],
]);

function character(overrides: Partial<M9RuleCharacterView> = {}): M9RuleCharacterView {
  return {
    characterId: CHAR_A,
    status: 'living',
    ageMonths: 24,
    bloodlineId: 'shinobi-m5:bloodline-1',
    locationId: 'shinobi-m1:location-hidden-leaf',
    skills: { ninjutsu: { xp: 120 } },
    ...overrides,
  };
}

function state(overrides: Partial<M9RuleStateProjection> = {}): M9RuleStateProjection {
  return {
    monthIndex: 12,
    controlledCharacterId: 'character_0009',
    characters: [character()],
    memberships: [],
    knowledge: [],
    artifacts: [],
    awakened: [],
    rules: { traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} },
    ...overrides,
  };
}

function context(overrides: Partial<M9RuleEvaluationContext> = {}): M9RuleEvaluationContext {
  return {
    state: state(),
    meters: METERS,
    ruleId: 'm9-test:rule-a',
    resolveProvinceId: (locationId) => locationId,
    ...overrides,
  };
}

function expectPredicate(
  predicate: M9Predicate,
  char: M9RuleCharacterView,
  ctx: M9RuleEvaluationContext,
  expected: boolean,
): void {
  expect(evaluateRulePredicate(predicate, char, ctx)).toBe(expected);
  const negated = evaluateRulePredicate({ ...predicate, negate: true } as M9Predicate, char, ctx);
  expect(negated).toBe(!expected);
}

function ruleRecord(overrides: Partial<M9RuleDefinition> = {}, ruleId = 'm9-test:rule-a'): M9RuleRecord {
  return {
    ruleId,
    definition: {
      labelKey: 'rule.label',
      trigger: { kind: 'monthly' },
      appliesTo: 'living_characters',
      capabilities: ['read:frozen', 'write:traits', 'write:meters', 'emit:events'],
      conditions: [],
      choices: [{
        choiceId: 'act',
        weights: { needBP: 10_000, costBP: 0 },
        effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-a' }],
      }],
      maxFiresPerWorld: 10,
      ...overrides,
    },
  };
}

describe('M9 predicates: all 15 closed kinds (design §5.3)', () => {
  it('1 character.living checks living/deceased and negate', () => {
    expectPredicate({ kind: 'character.living' }, character(), context(), true);
    expectPredicate({ kind: 'character.living' }, character({ status: 'deceased' }), context(), false);
  });

  it('2 character.controlled compares against politics.controlledCharacterId', () => {
    const ctx = context({ state: state({ controlledCharacterId: CHAR_A }) });
    expectPredicate({ kind: 'character.controlled' }, character(), ctx, true);
    expectPredicate({ kind: 'character.controlled' }, character({ characterId: CHAR_B }), ctx, false);
    expectPredicate(
      { kind: 'character.controlled' },
      character(),
      context({ state: state({ controlledCharacterId: null }) }),
      false,
    );
  });

  it('3 character.ageMonths compares the projected ageMonths', () => {
    expectPredicate({ kind: 'character.ageMonths', op: 'gte', value: 24 }, character(), context(), true);
    expectPredicate({ kind: 'character.ageMonths', op: 'gt', value: 24 }, character(), context(), false);
    expectPredicate({ kind: 'character.ageMonths', op: 'eq', value: 24 }, character({ ageMonths: 25 }), context(), false);
  });

  it('4 character.hasTrait reads rules.traitIdsByCharacterId[characterId]', () => {
    const withTrait = context({
      state: state({ rules: { traitIdsByCharacterId: { [CHAR_A]: ['m9-test:trait-a'] }, metersByCharacterId: {}, ruleFireCounts: {} } }),
    });
    expectPredicate({ kind: 'character.hasTrait', traitId: 'm9-test:trait-a' }, character(), withTrait, true);
    expectPredicate({ kind: 'character.hasTrait', traitId: 'm9-test:trait-b' }, character(), withTrait, false);
    expectPredicate({ kind: 'character.hasTrait', traitId: 'm9-test:trait-a' }, character({ characterId: CHAR_B }), withTrait, false);
    expectPredicate({ kind: 'character.hasTrait', traitId: 'm9-test:trait-a' }, character(), context(), false);
  });

  it('5 character.hasBloodline compares character.bloodlineId', () => {
    expectPredicate({ kind: 'character.hasBloodline', bloodlineId: 'shinobi-m5:bloodline-1' }, character(), context(), true);
    expectPredicate({ kind: 'character.hasBloodline', bloodlineId: 'shinobi-m5:bloodline-2' }, character(), context(), false);
    expectPredicate({ kind: 'character.hasBloodline', bloodlineId: 'shinobi-m5:bloodline-1' }, character({ bloodlineId: null }), context(), false);
  });

  it('6 character.carriesKnowledge reads known knowledge entries and carrierIds', () => {
    const knowledge = [
      { knowledgeId: 'shinobi-m6:knowledge-01', status: 'known' as const, carrierIds: [CHAR_A] },
      { knowledgeId: 'shinobi-m6:knowledge-02', status: 'lost' as const, carrierIds: [CHAR_A] },
      { knowledgeId: 'shinobi-m6:knowledge-03', status: 'unknown' as const, carrierIds: [] },
      { knowledgeId: 'shinobi-m6:knowledge-04', status: 'known' as const, carrierIds: [CHAR_B] },
    ];
    const ctx = context({ state: state({ knowledge }) });
    expectPredicate({ kind: 'character.carriesKnowledge', knowledgeId: 'shinobi-m6:knowledge-01' }, character(), ctx, true);
    expectPredicate({ kind: 'character.carriesKnowledge', knowledgeId: 'shinobi-m6:knowledge-02' }, character(), ctx, false);
    expectPredicate({ kind: 'character.carriesKnowledge', knowledgeId: 'shinobi-m6:knowledge-03' }, character(), ctx, false);
    expectPredicate({ kind: 'character.carriesKnowledge', knowledgeId: 'shinobi-m6:knowledge-04' }, character(), ctx, false);
    expectPredicate({ kind: 'character.carriesKnowledge', knowledgeId: 'shinobi-m6:knowledge-05' }, character(), ctx, false);
  });

  it('7 character.holdsArtifact checks intact artifacts held by the character', () => {
    const held = (overrides: Partial<M9RuleArtifactView> = {}): M9RuleArtifactView => ({
      artifactId: 'artifact_aaaaaaaaaaaa',
      blueprintId: 'shinobi-m7:artifact-founder-seal',
      status: 'intact',
      holder: { kind: 'character', id: CHAR_A },
      ...overrides,
    });
    const artifacts = [
      held(),
      held({ artifactId: 'artifact_bbbbbbbbbbbb', blueprintId: 'shinobi-m7:artifact-ward-mask', status: 'destroyed' }),
      held({ artifactId: 'artifact_cccccccccccc', blueprintId: 'shinobi-m7:artifact-ash-crown', holder: { kind: 'settlement', id: CHAR_A } }),
      held({ artifactId: 'artifact_dddddddddddd', blueprintId: 'shinobi-m7:artifact-blade-of-first-clan', holder: { kind: 'character', id: CHAR_B } }),
    ];
    const ctx = context({ state: state({ artifacts }) });
    expectPredicate({ kind: 'character.holdsArtifact' }, character(), ctx, true);
    expectPredicate({ kind: 'character.holdsArtifact', artifactId: 'shinobi-m7:artifact-founder-seal' }, character(), ctx, true);
    expectPredicate({ kind: 'character.holdsArtifact', artifactId: 'shinobi-m7:artifact-ward-mask' }, character(), ctx, false);
    expectPredicate({ kind: 'character.holdsArtifact', artifactId: 'shinobi-m7:artifact-ash-crown' }, character(), ctx, false);
    expectPredicate({ kind: 'character.holdsArtifact', artifactId: 'shinobi-m7:artifact-blade-of-first-clan' }, character(), ctx, false);
    expectPredicate({ kind: 'character.holdsArtifact' }, character(), context(), false);
  });

  it('8 character.holdsOffice reads active politics memberships', () => {
    const memberships = [
      { officeId: 'shinobi-m3:office-authority-s1', characterId: CHAR_A, status: 'active' as const },
      { officeId: 'shinobi-m3:office-authority-s2', characterId: CHAR_A, status: 'inactive' as const },
      { officeId: 'shinobi-m3:office-authority-s3', characterId: CHAR_B, status: 'active' as const },
    ];
    const ctx = context({ state: state({ memberships }) });
    expectPredicate({ kind: 'character.holdsOffice' }, character(), ctx, true);
    expectPredicate({ kind: 'character.holdsOffice', officeId: 'shinobi-m3:office-authority-s1' }, character(), ctx, true);
    expectPredicate({ kind: 'character.holdsOffice', officeId: 'shinobi-m3:office-authority-s2' }, character(), ctx, false);
    expectPredicate({ kind: 'character.holdsOffice', officeId: 'shinobi-m3:office-authority-s3' }, character(), ctx, false);
    expectPredicate({ kind: 'character.holdsOffice' }, character(), context(), false);
  });

  it('9 character.skillXp reads skills[skillId].xp with 0 default', () => {
    expectPredicate({ kind: 'character.skillXp', skillId: 'ninjutsu', op: 'gte', value: 120 }, character(), context(), true);
    expectPredicate({ kind: 'character.skillXp', skillId: 'ninjutsu', op: 'gt', value: 120 }, character(), context(), false);
    expectPredicate({ kind: 'character.skillXp', skillId: 'taijutsu', op: 'eq', value: 0 }, character(), context(), true);
    expectPredicate({ kind: 'character.skillXp', skillId: 'taijutsu', op: 'gte', value: 1 }, character(), context(), false);
  });

  it('10 character.meter uses the lazy stored ?? initial value and compares', () => {
    const stored = context({
      state: state({ rules: { traitIdsByCharacterId: {}, metersByCharacterId: { [CHAR_A]: { 'm9-test:meter-a': 7 } }, ruleFireCounts: {} } }),
    });
    expectPredicate({ kind: 'character.meter', meterId: 'm9-test:meter-a', op: 'gte', value: 7 }, character(), stored, true);
    expectPredicate({ kind: 'character.meter', meterId: 'm9-test:meter-a', op: 'gte', value: 8 }, character(), stored, false);
    expectPredicate({ kind: 'character.meter', meterId: 'm9-test:meter-a', op: 'eq', value: 3 }, character(), context(), true);
    expectPredicate({ kind: 'character.meter', meterId: 'm9-test:meter-a', op: 'gte', value: 4 }, character(), context(), false);
    expectPredicate({ kind: 'character.meter', meterId: 'm9-test:meter-missing', op: 'eq', value: 0 }, character(), context(), false);
  });

  it('11 character.hasAwakened checks an active awakened record for the character', () => {
    const awakened = [
      { characterId: CHAR_A, status: 'ended' as const },
      { characterId: CHAR_B, status: 'active' as const },
    ];
    const ctx = context({ state: state({ awakened }) });
    expectPredicate({ kind: 'character.hasAwakened' }, character(), ctx, false);
    expectPredicate({ kind: 'character.hasAwakened' }, character({ characterId: CHAR_B }), ctx, true);
    const active = context({ state: state({ awakened: [{ characterId: CHAR_A, status: 'active' }] }) });
    expectPredicate({ kind: 'character.hasAwakened' }, character(), active, true);
  });

  it('12 character.inProvince resolves the location through the injected province mapping', () => {
    expectPredicate({ kind: 'character.inProvince', provinceId: 'shinobi-m1:location-hidden-leaf' }, character(), context(), true);
    expectPredicate({ kind: 'character.inProvince', provinceId: 'shinobi-m3:province-p4' }, character(), context(), false);
    const ctx = context({
      resolveProvinceId: (locationId) => (locationId === 'shinobi-m1:location-hidden-leaf' ? 'shinobi-m3:province-p4' : locationId),
    });
    expectPredicate({ kind: 'character.inProvince', provinceId: 'shinobi-m3:province-p4' }, character(), ctx, true);
    expectPredicate({ kind: 'character.inProvince', provinceId: 'shinobi-m1:location-hidden-leaf' }, character(), ctx, false);
    const unresolved = context({ resolveProvinceId: () => null });
    expectPredicate({ kind: 'character.inProvince', provinceId: 'shinobi-m1:location-hidden-leaf' }, character(), unresolved, false);
  });

  it('13 world.monthIndex compares the projected monthIndex', () => {
    expectPredicate({ kind: 'world.monthIndex', op: 'eq', value: 12 }, character(), context(), true);
    expectPredicate({ kind: 'world.monthIndex', op: 'gt', value: 12 }, character(), context(), false);
    expectPredicate({ kind: 'world.monthIndex', op: 'lte', value: 12 }, character(), context(), true);
  });

  it('14 world.traitCount counts living characters with the trait only', () => {
    const chars = [
      character({ characterId: CHAR_A }),
      character({ characterId: CHAR_B }),
      character({ characterId: 'character_0003', status: 'deceased' }),
    ];
    const ctx = context({
      state: state({
        characters: chars,
        rules: {
          traitIdsByCharacterId: {
            [CHAR_A]: ['m9-test:trait-a'],
            [CHAR_B]: ['m9-test:trait-a'],
            character_0003: ['m9-test:trait-a'],
          },
          metersByCharacterId: {},
          ruleFireCounts: {},
        },
      }),
    });
    expectPredicate({ kind: 'world.traitCount', traitId: 'm9-test:trait-a', op: 'eq', value: 2 }, character(), ctx, true);
    expectPredicate({ kind: 'world.traitCount', traitId: 'm9-test:trait-a', op: 'gte', value: 3 }, character(), ctx, false);
    expectPredicate({ kind: 'world.traitCount', traitId: 'm9-test:trait-b', op: 'eq', value: 0 }, character(), ctx, true);
  });

  it('15 rule.fires reads rules.ruleFireCounts[ruleId] with 0 default', () => {
    const ctx = context({
      ruleId: 'm9-test:rule-a',
      state: state({ rules: { traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: { 'm9-test:rule-a': 2 } } }),
    });
    expectPredicate({ kind: 'rule.fires', op: 'gte', value: 2 }, character(), ctx, true);
    expectPredicate({ kind: 'rule.fires', op: 'gt', value: 2 }, character(), ctx, false);
    expectPredicate({ kind: 'rule.fires', op: 'eq', value: 0 }, character(), context(), true);
  });
});

describe('M9 triggers and eligible characters (design §5.5)', () => {
  it('monthly always matches and event triggers only see the current month retained events', () => {
    expect(triggerMatches({ kind: 'monthly' }, 12, [])).toBe(true);
    const events = [
      { type: 'character_born', monthIndex: 11 },
      { type: 'character_died', monthIndex: 12 },
    ];
    expect(triggerMatches({ kind: 'event', eventTypes: ['character_born'] }, 12, events)).toBe(false);
    expect(triggerMatches({ kind: 'event', eventTypes: ['character_died'] }, 12, events)).toBe(true);
    expect(triggerMatches({ kind: 'event', eventTypes: ['breakthrough_achieved'] }, 12, events)).toBe(false);
    expect(triggerMatches({ kind: 'event', eventTypes: ['character_died'] }, 13, events)).toBe(false);
  });

  it('selects living characters sorted by stable id', () => {
    const chars = [
      character({ characterId: 'character_0003' }),
      character({ characterId: 'character_0001' }),
      character({ characterId: 'character_0002', status: 'deceased' }),
    ];
    const selected = selectEligibleCharacters(ruleRecord().definition, state({ characters: chars }));
    expect(selected.map((entry) => entry.characterId)).toEqual(['character_0001', 'character_0003']);
  });
  it('selects only the living controlled character for appliesTo controlled_character', () => {
    const chars = [
      character({ characterId: 'character_0001' }),
      character({ characterId: 'character_0003' }),
      character({ characterId: 'character_0004', status: 'deceased' }),
    ];
    const definition = ruleRecord({ appliesTo: 'controlled_character' }).definition;
    expect(selectEligibleCharacters(definition, state({
      characters: chars, controlledCharacterId: 'character_0003',
    })).map((entry) => entry.characterId)).toEqual(['character_0003']);
    expect(selectEligibleCharacters(definition, state({
      characters: chars, controlledCharacterId: 'character_0004',
    }))).toEqual([]);
    expect(selectEligibleCharacters(definition, state({
      characters: chars, controlledCharacterId: null,
    }))).toEqual([]);
  });

  it('resolves provinces from the pinned M3 map with an identity fallback', () => {
    const registry = createM9ContentRegistry();
    const resolve = resolveProvinceIdFromRegistry(registry);
    expect(resolve('shinobi-m1:location-hidden-leaf')).toBe('shinobi-m1:location-hidden-leaf');
    expect(resolve('shinobi-m3:settlement-s1')).toBe('shinobi-m1:location-hidden-leaf');
    expect(resolve('shinobi-m3:province-p8')).toBe('shinobi-m3:province-p8');
    expect(resolve('m9-test:unknown')).toBeNull();

    const minimal: M9RuleContentRegistryView = {
      definitions: () => [
        { id: 'shinobi-m1:location-hidden-leaf', kind: 'location', data: {} },
        { id: 'shinobi-m3:province-p4', kind: 'location', data: {} },
        { id: 'shinobi-m5:bloodline-1', kind: 'm5_bloodline', data: {} },
      ],
    };
    const fallback = resolveProvinceIdFromRegistry(minimal);
    expect(fallback('shinobi-m1:location-hidden-leaf')).toBe('shinobi-m1:location-hidden-leaf');
    expect(fallback('shinobi-m5:bloodline-1')).toBeNull();
  });
});

describe('M9 evaluateRule: condition → choice → effect plan (design §5.5)', () => {
  it('returns not_fired when any condition fails and counts condition steps', () => {
    const rule = ruleRecord({
      conditions: [
        { kind: 'character.living' },
        { kind: 'character.hasTrait', traitId: 'm9-test:trait-a' },
      ],
    });
    const steps = createRuleStepCounter();
    const result = evaluateRule({
      rule, character: character(), context: context(), steps,
    });
    expect(result).toEqual({ kind: 'not_fired', reason: 'conditions' });
    expect(steps.steps).toBe(2);
  });

  it('does not evaluate conditions for a deceased character', () => {
    const rule = ruleRecord({ conditions: [{ kind: 'character.living' }] });
    const steps = createRuleStepCounter();
    const result = evaluateRule({
      rule, character: character({ status: 'deceased' }), context: context(), steps,
    });
    expect(result).toEqual({ kind: 'not_fired', reason: 'conditions' });
    expect(steps.steps).toBe(0);
  });

  it('checks cost eligibility per choice and marks unaffordable choices ineligible', () => {
    const rule = ruleRecord({
      choices: [
        {
          choiceId: 'expensive',
          weights: { needBP: 10_000, costBP: 0 },
          cost: [{ meterId: 'm9-test:meter-a', amount: 4 }],
          effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-a' }],
        },
        {
          choiceId: 'cheap',
          weights: { needBP: 10_000, costBP: 0 },
          cost: [{ meterId: 'm9-test:meter-a', amount: 3 }],
          effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-b' }],
        },
      ],
    });
    // initial meter-a = 3: expensive (4) is ineligible, cheap (3) is eligible.
    const result = evaluateRule({
      rule, character: character(), context: context(), steps: createRuleStepCounter(),
    });
    expect(result.kind).toBe('fired');
    if (result.kind !== 'fired') return;
    expect(result.plan.choiceId).toBe('cheap');
    expect(result.plan.cost).toEqual([{ meterId: 'm9-test:meter-a', amount: 3 }]);
    expect(result.plan.effects).toEqual([{ kind: 'trait.add', traitId: 'm9-test:trait-b' }]);

    // With stored meter-a = 4 both are eligible; expensive has higher costBP-derived score.
    const storedContext = context({
      state: state({ rules: {
        traitIdsByCharacterId: {},
        metersByCharacterId: { [CHAR_A]: { 'm9-test:meter-a': 4 } },
        ruleFireCounts: {},
      } }),
    });
    const both = evaluateRule({
      rule, character: character(), context: storedContext, steps: createRuleStepCounter(),
    });
    expect(both.kind).toBe('fired');
    if (both.kind === 'fired') {
      // Need factor for v=4 is 6000; cheap costBP(3)=9970, expensive costBP(4)=9960.
      // Both carry need weight 10000, so the higher need factor dominates equally; scores:
      // cheap: floor(6000*10000/10000)=6000; expensive: 6000 => tie -> 'cheap' < 'expensive'.
      expect(both.plan.choiceId).toBe('cheap');
      expect(both.plan.scoreBP).toBe(6_000);
      expect(both.plan.tie).toBe(true);
    }
  });

  it('returns not_fired no_eligible_choice when every choice is unaffordable', () => {
    const rule = ruleRecord({
      choices: [{
        choiceId: 'act',
        weights: { needBP: 10_000, costBP: 0 },
        cost: [{ meterId: 'm9-test:meter-a', amount: 4 }],
        effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-a' }],
      }],
    });
    const result = evaluateRule({
      rule, character: character(), context: context(), steps: createRuleStepCounter(),
    });
    expect(result).toEqual({ kind: 'not_fired', reason: 'no_eligible_choice' });
  });

  it('scores needBP / costBP with weights and selects highest score, breaking ties by choiceId', () => {
    const rule = ruleRecord({
      needMeterId: 'm9-test:meter-a',
      choices: [
        { choiceId: 'zeta', weights: { needBP: 10_000, costBP: 0 }, effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-a' }] },
        { choiceId: 'alpha', weights: { needBP: 10_000, costBP: 0 }, effects: [] },
        { choiceId: 'costly', weights: { needBP: 0, costBP: 10_000 }, effects: [] },
      ],
    });
    // meter-a initial 3 -> needBP = 7000; no cost -> costBP = 10000.
    const result = evaluateRule({
      rule, character: character(), context: context(), steps: createRuleStepCounter(),
    });
    expect(result.kind).toBe('fired');
    if (result.kind !== 'fired') return;
    // 'costly' scores 10000, 'alpha'/'zeta' score 7000 -> highest wins, no tie.
    expect(result.plan.choiceId).toBe('costly');
    expect(result.plan.scoreBP).toBe(10_000);
    expect(result.plan.tie).toBe(false);
    expect(result.plan.needFactorBP).toBe(7_000);
    expect(result.plan.costFactorBP).toBe(10_000);

    const tied = evaluateRule({
      rule: ruleRecord({
        needMeterId: 'm9-test:meter-a',
        choices: [
          { choiceId: 'zeta', weights: { needBP: 10_000, costBP: 0 }, effects: [] },
          { choiceId: 'alpha', weights: { needBP: 10_000, costBP: 0 }, effects: [] },
        ],
      }),
      character: character(),
      context: context(),
      steps: createRuleStepCounter(),
    });
    expect(tied.kind).toBe('fired');
    if (tied.kind === 'fired') {
      expect(tied.plan.choiceId).toBe('alpha');
      expect(tied.plan.scoreBP).toBe(7_000);
      expect(tied.plan.tie).toBe(true);
    }
  });

  it('resolves the default need meter from the first cost or first meter.add effect', () => {
    const fromEffect = evaluateRule({
      rule: ruleRecord({
        choices: [{
          choiceId: 'act',
          weights: { needBP: 10_000, costBP: 0 },
          effects: [{ kind: 'meter.add', meterId: 'm9-test:meter-b', delta: 1 }],
        }],
      }),
      character: character(),
      context: context(),
      steps: createRuleStepCounter(),
    });
    expect(fromEffect.kind).toBe('fired');
    if (fromEffect.kind === 'fired') {
      // meter-b initial 1000 == max -> needBP 0.
      expect(fromEffect.plan.needFactorBP).toBe(0);
      expect(fromEffect.plan.scoreBP).toBe(0);
    }

    const noMeter = evaluateRule({
      rule: ruleRecord({
        choices: [{
          choiceId: 'defer',
          weights: { needBP: 10_000, costBP: 0 },
          effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-a' }],
        }],
      }),
      character: character(),
      context: context(),
      steps: createRuleStepCounter(),
    });
    expect(noMeter.kind).toBe('fired');
    if (noMeter.kind === 'fired') {
      expect(noMeter.plan.needFactorBP).toBe(M9_NEED_FACTOR_DEFAULT_BP);
      expect(noMeter.plan.scoreBP).toBe(5_000);
    }
  });

  it('evaluates choice.when predicates and skips choices whose when fails', () => {
    const rule = ruleRecord({
      choices: [
        {
          choiceId: 'blocked',
          weights: { needBP: 10_000, costBP: 0 },
          when: [{ kind: 'world.monthIndex', op: 'lt', value: 0 }],
          effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-a' }],
        },
        {
          choiceId: 'open',
          weights: { needBP: 10_000, costBP: 0 },
          when: [{ kind: 'world.monthIndex', op: 'gte', value: 0 }],
          effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-b' }],
        },
      ],
    });
    const result = evaluateRule({
      rule, character: character(), context: context(), steps: createRuleStepCounter(),
    });
    expect(result.kind).toBe('fired');
    if (result.kind === 'fired') expect(result.plan.choiceId).toBe('open');
  });

  it('counts condition, when and chosen-effect steps and enforces the injected step cap', () => {
    const rule = ruleRecord({
      conditions: [
        { kind: 'character.living' },
        { kind: 'world.monthIndex', op: 'gte', value: 0 },
      ],
      choices: [{
        choiceId: 'act',
        weights: { needBP: 10_000, costBP: 0 },
        when: [{ kind: 'world.monthIndex', op: 'gte', value: 0 }],
        effects: [
          { kind: 'trait.add', traitId: 'm9-test:trait-a' },
          { kind: 'meter.add', meterId: 'm9-test:meter-a', delta: 1 },
        ],
      }],
    });
    const counter = createRuleStepCounter();
    const okResult = evaluateRule({ rule, character: character(), context: context(), steps: counter });
    expect(okResult.kind).toBe('fired');
    expect(counter.steps).toBe(5);

    // Right at the cap: exactly 5 steps are allowed.
    const atCap = createRuleStepCounter(5);
    expect(evaluateRule({ rule, character: character(), context: context(), steps: atCap }).kind).toBe('fired');
    expect(atCap.steps).toBe(5);

    // One step over the cap rejects deterministically (at the second chosen effect).
    const overCap = createRuleStepCounter(4);
    const rejected = evaluateRule({ rule, character: character(), context: context(), steps: overCap });
    expect(rejected.kind).toBe('rejected');
    if (rejected.kind === 'rejected') {
      expect(rejected.code).toBe('RULE_EVALUATION_LIMIT');
      expect(rejected.message).toContain('[RULE_EVALUATION_LIMIT]');
    }
    expect(overCap.steps).toBe(5);
  });

  it('produces an applicable plan for the effects module', () => {
    const rule = ruleRecord({
      choices: [{
        choiceId: 'act',
        weights: { needBP: 7_000, costBP: 3_000 },
        cost: [{ meterId: 'm9-test:meter-a', amount: 1 }],
        effects: [
          { kind: 'trait.add', traitId: 'm9-test:trait-a' },
          { kind: 'meter.add', meterId: 'm9-test:meter-a', delta: -1 },
        ],
      }],
    });
    const rules = { traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} };
    const ctx = context({ state: state({ rules }) });
    const result = evaluateRule({ rule, character: character(), context: ctx, steps: createRuleStepCounter() });
    expect(result.kind).toBe('fired');
    if (result.kind !== 'fired') return;
    const applied = applyRuleChoiceEffects({
      rules,
      meters: METERS,
      characterId: CHAR_A,
      cost: result.plan.cost,
      effects: result.plan.effects,
    });
    expect(applied.ok).toBe(true);
    if (applied.ok) {
      expect(applied.outcomes.traitsAdded).toEqual(['m9-test:trait-a']);
      expect(applied.outcomes.meterChanges).toEqual([{ meterId: 'm9-test:meter-a', before: 3, after: 1 }]);
    }
  });
});
