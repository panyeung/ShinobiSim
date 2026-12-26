import { describe, expect, it } from 'vitest';

import { createM9ContentRegistry } from '../../../src/simulation/core/m9Content';
import * as M9Types from '../../../src/simulation/core/m9Types';
import type { ContentPack } from '../../../src/simulation/core/registry';
import type { M9RulesState } from '../../../src/simulation/core/m9Types';
import {
  M9_MAX_WEIGHT_BP,
  type M9RuleDefinition,
} from '../../../src/simulation/rules/types';
import type { M9RuleCharacterView } from '../../../src/simulation/rules/evaluate';
import {
  runM9RuleStage,
  type M9RuleEventPush,
  type M9RuleFiredEventDraft,
  type M9RuleStageDraft,
  type M9RuleStageInput,
  type M9RuleStageResult,
} from '../../../src/simulation/rules/monthly';
import type { M9RuleRecord } from '../../../src/simulation/rules/validate';

const PACK: ContentPack = {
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
const REGISTRY = createM9ContentRegistry().withPacks(PACK);

function character(
  characterId: string,
  overrides: Partial<M9RuleCharacterView> = {},
): M9RuleCharacterView {
  return {
    characterId,
    status: 'living',
    ageMonths: 24,
    bloodlineId: 'shinobi-m5:bloodline-1',
    locationId: 'shinobi-m1:location-hidden-leaf',
    skills: {},
    ...overrides,
  };
}

function emptyRules(): M9RulesState {
  return { traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} };
}

function makeDraft(overrides: Partial<M9RuleStageDraft> = {}): M9RuleStageDraft {
  return {
    clock: { monthIndex: 12 },
    characters: [character('character_0002'), character('character_0001')],
    politics: { controlledCharacterId: 'character_0001', memberships: [] },
    civics: { knowledge: [] },
    supernatural: { artifacts: [], awakened: [] },
    rules: emptyRules(),
    ...overrides,
  };
}

function makeRule(ruleId: string, overrides: Partial<M9RuleDefinition> = {}): M9RuleRecord {
  return {
    ruleId,
    definition: {
      labelKey: 'm9.test.rule.label',
      trigger: { kind: 'monthly' },
      appliesTo: 'living_characters',
      capabilities: ['read:frozen', 'write:traits', 'write:meters', 'emit:events'],
      conditions: [],
      choices: [{
        choiceId: 'act',
        weights: { needBP: M9_MAX_WEIGHT_BP, costBP: 0 },
        effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-a' }],
      }],
      maxFiresPerWorld: 100,
      ...overrides,
    },
  };
}

function run(
  draft: M9RuleStageDraft,
  rules: readonly M9RuleRecord[],
  options: {
    monthIndex?: number;
    monthlyId?: string;
    retainedMonthEvents?: readonly { type: string; monthIndex: number }[];
  } = {},
): { result: M9RuleStageResult; pushed: M9RuleFiredEventDraft[] } {
  const pushed: M9RuleFiredEventDraft[] = [];
  const push: M9RuleEventPush = (_type, event) => { pushed.push(event); };
  const input: M9RuleStageInput = {
    draft,
    monthIndex: options.monthIndex ?? draft.clock.monthIndex,
    monthlyId: options.monthlyId ?? 'cmd_advance_001',
    retainedMonthEvents: options.retainedMonthEvents ?? [],
    ruleSet: { rules },
    registry: REGISTRY,
    push,
  };
  const result = runM9RuleStage(input);
  return { result, pushed };
}

function assertFiredEventValid(event: M9RuleFiredEventDraft, index = 1): void {
  const parsed = M9Types.ruleFiredEventSchema.safeParse({
    ...event,
    eventFormatVersion: M9Types.M9_EVENT_FORMAT_VERSION,
    id: `evt_${String(index).padStart(6, '0')}`,
    sequence: index,
  });
  expect(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues)).toBe(true);
}

describe('M9 rule stage ordering, events and limits (design §5.5, I-32, I-38)', () => {
  it('orders rules by definition id and living characters by id, seeing earlier rule writes', () => {
    const draft = makeDraft();
    const ruleA = makeRule('m9-test:rule-a', {
      choices: [{
        choiceId: 'act',
        weights: { needBP: M9_MAX_WEIGHT_BP, costBP: 0 },
        effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-a' }],
      }],
    });
    const ruleB = makeRule('m9-test:rule-b', {
      conditions: [{ kind: 'character.hasTrait', traitId: 'm9-test:trait-a' }],
      choices: [{
        choiceId: 'act',
        weights: { needBP: M9_MAX_WEIGHT_BP, costBP: 0 },
        effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-b' }],
      }],
    });
    // Input order is reversed on purpose: the stage sorts by ruleId.
    const { result, pushed } = run(draft, [ruleB, ruleA], { monthlyId: 'cmd_advance_007' });
    expect(result).toEqual({ status: 'ok', firedCount: 4, steps: 6 });
    expect(pushed.map((event) => [event.payload.ruleId, event.payload.characterId])).toEqual([
      ['m9-test:rule-a', 'character_0001'],
      ['m9-test:rule-a', 'character_0002'],
      ['m9-test:rule-b', 'character_0001'],
      ['m9-test:rule-b', 'character_0002'],
    ]);
    expect(draft.rules.ruleFireCounts).toEqual({ 'm9-test:rule-a': 2, 'm9-test:rule-b': 2 });
    expect(draft.rules.traitIdsByCharacterId).toEqual({
      character_0001: ['m9-test:trait-a', 'm9-test:trait-b'],
      character_0002: ['m9-test:trait-a', 'm9-test:trait-b'],
    });
    for (const [index, event] of pushed.entries()) {
      expect(event.type).toBe('rule_fired');
      expect(event.monthIndex).toBe(12);
      expect(event.commandExecutionId).toBe('cmd_advance_007');
      expect(event.budgetClass).toBe('rule_monthly');
      expect(event.visibility).toBe('objective');
      expect(event.causalRefs).toEqual([]);
      expect(event.participants).toEqual([{ kind: 'character', id: event.payload.characterId }]);
      expect(event.payload.choiceId).toBe('act');
      expect(event.payload.scoreBP).toBeGreaterThanOrEqual(0);
      expect(event.payload.scoreBP).toBeLessThanOrEqual(10_000);
      expect(event.payload.tie).toBe(false);
      expect(event.payload.outcomes).toEqual({
        traitsAdded: [event.payload.ruleId === 'm9-test:rule-a' ? 'm9-test:trait-a' : 'm9-test:trait-b'],
        traitsRemoved: [],
        meterChanges: [],
      });
      assertFiredEventValid(event, index + 1);
    }
  });

  it('writes only draft.rules and reads no RNG (I-38)', () => {
    const rich = {
      ...makeDraft(),
      rng: { state: '0123456789abcdef', streams: { 'character.ai': 'fedcba9876543210' } },
      economy: { balances: { 'shinobi-m3:settlement-s1': { food: 42 } } },
      healthByCharacterId: { character_0001: { vitality: 100 } },
      relationships: [{ relationshipId: 'rel_000001' }],
      memories: [],
      goals: [],
      activities: [],
      clans: [],
      parentage: [],
      completedTeachings: [],
      commandLog: [{ commandId: 'cmd_advance_000', revision: 9 }],
      revision: 9,
      eventSequence: 120,
    };
    const before = structuredClone(rich);
    const { result, pushed } = run(rich, [makeRule('m9-test:rule-a')], { monthlyId: 'cmd_advance_008' });
    expect(result.status).toBe('ok');
    expect(pushed).toHaveLength(2);
    // Every frozen slice (including rng and commandLog) is deep-equal; only rules changed.
    for (const key of [
      'clock', 'characters', 'politics', 'civics', 'supernatural', 'rng', 'economy',
      'healthByCharacterId', 'relationships', 'memories', 'goals', 'activities', 'clans',
      'parentage', 'completedTeachings', 'commandLog', 'revision', 'eventSequence',
    ] as const) {
      expect(structuredClone(rich[key]), key).toEqual(before[key]);
    }
    expect(rich.rules.traitIdsByCharacterId).toEqual({
      character_0001: ['m9-test:trait-a'],
      character_0002: ['m9-test:trait-a'],
    });
    expect(rich.rules.ruleFireCounts).toEqual({ 'm9-test:rule-a': 2 });
  });

  it('applies maxFiresPerWorld per rule across characters and months', () => {
    const draft = makeDraft({
      characters: [character('character_0003'), character('character_0001'), character('character_0002')],
    });
    const limited = makeRule('m9-test:rule-a', { maxFiresPerWorld: 1 });
    const first = run(draft, [limited]);
    expect(first.result.status).toBe('ok');
    expect(first.pushed.map((event) => event.payload.characterId)).toEqual(['character_0001']);
    expect(draft.rules.ruleFireCounts).toEqual({ 'm9-test:rule-a': 1 });

    // A second month sees the persisted count and does not fire again.
    const nextDraft = makeDraft({
      clock: { monthIndex: 13 },
      characters: [character('character_0001')],
      rules: structuredClone(draft.rules),
    });
    const second = run(nextDraft, [limited], { monthIndex: 13 });
    expect(second.result).toEqual({ status: 'ok', firedCount: 0, steps: 0 });
    expect(second.pushed).toEqual([]);
  });

  it('allows exactly 32 fires per month and rejects the 33rd with RULE_FIRE_LIMIT atomically', () => {
    const chars32 = Array.from({ length: 32 }, (_, index) => character(`character_${String(index + 1).padStart(4, '0')}`));
    const okDraft = makeDraft({ characters: chars32 });
    const okRun = run(okDraft, [makeRule('m9-test:rule-a', { maxFiresPerWorld: 100 })]);
    expect(okRun.result).toEqual({ status: 'ok', firedCount: 32, steps: 32 });
    expect(okRun.pushed).toHaveLength(32);
    expect(okDraft.rules.ruleFireCounts).toEqual({ 'm9-test:rule-a': 32 });

    const chars33 = Array.from({ length: 33 }, (_, index) => character(`character_${String(index + 1).padStart(4, '0')}`));
    const draft = makeDraft({ characters: chars33 });
    const before = structuredClone(draft);
    const rejected = run(draft, [makeRule('m9-test:rule-a', { maxFiresPerWorld: 100 })]);
    expect(rejected.result.status).toBe('rejected');
    if (rejected.result.status !== 'rejected') return;
    expect(rejected.result.code).toBe('RULE_FIRE_LIMIT');
    expect(rejected.result.message).toContain('[RULE_FIRE_LIMIT]');
    expect(rejected.result.firedCount).toBe(32);
    expect(rejected.pushed).toEqual([]);
    expect(draft).toEqual(before);
  });

  it('rejects over-budget step evaluation with RULE_EVALUATION_LIMIT atomically', () => {
    const chars = Array.from({ length: 128 }, (_, index) => character(`character_${String(index + 1).padStart(4, '0')}`));
    const predicates = Array.from({ length: 8 }, () => ({
      kind: 'world.monthIndex' as const, op: 'gte' as const, value: 0,
    }));
    const when = Array.from({ length: 4 }, () => ({
      kind: 'world.monthIndex' as const, op: 'gte' as const, value: 0,
    }));
    const choices = ['c0', 'c1', 'c2', 'c3'].map((choiceId) => ({
      choiceId,
      weights: { needBP: M9_MAX_WEIGHT_BP, costBP: 0 },
      cost: [{ meterId: 'm9-test:meter-a', amount: 1_000 }],
      when,
      effects: [{ kind: 'trait.add' as const, traitId: 'm9-test:trait-a' }],
    }));
    const rules = Array.from({ length: 22 }, (_, index) => makeRule(
      `m9-test:rule-${String(index + 1).padStart(2, '0')}`,
      { conditions: predicates, choices, maxFiresPerWorld: 100 },
    ));
    const draft = makeDraft({ characters: chars });
    const before = structuredClone(draft);
    const rejected = run(draft, rules);
    expect(rejected.result.status).toBe('rejected');
    if (rejected.result.status !== 'rejected') return;
    expect(rejected.result.code).toBe('RULE_EVALUATION_LIMIT');
    expect(rejected.result.message).toContain('[RULE_EVALUATION_LIMIT]');
    expect(rejected.result.steps).toBe(65_665);
    expect(rejected.pushed).toEqual([]);
    expect(draft).toEqual(before);
  });

  it('rejects a 9th trait with RULE_STATE_LIMIT atomically', () => {
    const eight = Array.from({ length: 8 }, (_, index) => `m9-test:trait-${index + 1}`);
    const draft = makeDraft({
      characters: [character('character_0001')],
      rules: {
        traitIdsByCharacterId: { character_0001: eight },
        metersByCharacterId: {},
        ruleFireCounts: {},
      },
    });
    const before = structuredClone(draft);
    const rule = makeRule('m9-test:rule-a', {
      choices: [{
        choiceId: 'act',
        weights: { needBP: M9_MAX_WEIGHT_BP, costBP: 0 },
        effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-9' }],
      }],
    });
    const rejected = run(draft, [rule]);
    expect(rejected.result.status).toBe('rejected');
    if (rejected.result.status !== 'rejected') return;
    expect(rejected.result.code).toBe('RULE_STATE_LIMIT');
    expect(rejected.result.message).toContain('[RULE_STATE_LIMIT]');
    expect(rejected.pushed).toEqual([]);
    expect(draft).toEqual(before);
  });

  it('matches event triggers against current-month retained events only', () => {
    const rule = makeRule('m9-test:rule-a', {
      trigger: { kind: 'event', eventTypes: ['character_born'] },
    });
    const previousMonth = run(makeDraft(), [rule], {
      retainedMonthEvents: [{ type: 'character_born', monthIndex: 11 }],
    });
    expect(previousMonth.result).toEqual({ status: 'ok', firedCount: 0, steps: 0 });
    expect(previousMonth.pushed).toEqual([]);

    const otherType = run(makeDraft(), [rule], {
      retainedMonthEvents: [{ type: 'character_died', monthIndex: 12 }],
    });
    expect(otherType.result).toEqual({ status: 'ok', firedCount: 0, steps: 0 });

    const current = run(makeDraft(), [rule], {
      retainedMonthEvents: [{ type: 'character_born', monthIndex: 12 }],
    });
    expect(current.result.status).toBe('ok');
    expect(current.pushed).toHaveLength(2);
  });

  it('applies controlled_character only to the living controlled character', () => {
    const rule = makeRule('m9-test:rule-a', { appliesTo: 'controlled_character' });
    const draft = makeDraft({
      characters: [character('character_0001'), character('character_0002')],
      politics: { controlledCharacterId: 'character_0002', memberships: [] },
    });
    const { result, pushed } = run(draft, [rule]);
    expect(result.status).toBe('ok');
    expect(pushed.map((event) => event.payload.characterId)).toEqual(['character_0002']);

    const deadControlled = run(makeDraft({
      characters: [character('character_0001'), character('character_0002', { status: 'deceased' })],
      politics: { controlledCharacterId: 'character_0002', memberships: [] },
    }), [rule]);
    expect(deadControlled.pushed).toEqual([]);
  });

  it('rejects stage inputs that disagree on monthIndex or lack a monthly execution id', () => {
    const draft = makeDraft();
    expect(() => run(draft, [makeRule('m9-test:rule-a')], { monthIndex: 11 })).toThrow(RangeError);
    expect(() => run(draft, [makeRule('m9-test:rule-a')], { monthlyId: '' })).toThrow(RangeError);
    expect(() => runM9RuleStage({
      draft,
      monthIndex: 12,
      monthlyId: 'cmd_advance_001',
      retainedMonthEvents: [],
      ruleSet: { rules: [] },
      registry: REGISTRY,
      push: null as unknown as M9RuleEventPush,
    })).toThrow(RangeError);
  });

  it('uses the frozen stage constants from the C1 contract', () => {
    expect(M9Types.M9_RULE_MONTHLY_CAP).toBe(32);
    expect(M9Types.M9_RULE_STEP_CAP_PER_MONTH).toBe(65_664);
  });
});
