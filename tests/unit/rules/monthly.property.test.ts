import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { compareStableIds } from '../../../src/simulation/core/ids';
import * as M9Types from '../../../src/simulation/core/m9Types';
import type { M9RulesState } from '../../../src/simulation/core/m9Types';
import { createM9ContentRegistry } from '../../../src/simulation/core/m9Content';
import type { ContentPack } from '../../../src/simulation/core/registry';
import {
  M9_MAX_WEIGHT_BP,
  type M9Effect,
  type M9Predicate,
  type M9RuleChoice,
  type M9RuleDefinition,
  type M9RuleComparisonOp,
  type M9Trigger,
} from '../../../src/simulation/rules/types';
import {
  createRuleStepCounter,
  evaluateRule,
  type M9RuleCharacterView,
} from '../../../src/simulation/rules/evaluate';
import {
  runM9RuleStage,
  type M9RuleEventPush,
  type M9RuleFiredEventDraft,
  type M9RuleStageDraft,
  type M9RuleStageResult,
} from '../../../src/simulation/rules/monthly';
import type { M9RuleRecord } from '../../../src/simulation/rules/validate';
import { M9_MAX_EFFECTS_PER_CHOICE } from '../../../src/simulation/rules/types';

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
const METER_DEFS = new Map([
  ['m9-test:meter-a', { min: 0, max: 10, initial: 3 }],
  ['m9-test:meter-b', { min: 0, max: 1_000, initial: 1_000 }],
] as const);

const CHAR_IDS = ['character_0001', 'character_0002', 'character_0003', 'character_0004'] as const;
const TRAIT_IDS = ['m9-test:trait-a', 'm9-test:trait-b', 'm9-test:trait-c', 'm9-test:trait-d'] as const;
const RULE_IDS = ['m9-test:rule-a', 'm9-test:rule-b'] as const;
const OPS: readonly M9RuleComparisonOp[] = ['gte', 'lte', 'gt', 'lt', 'eq', 'neq'];

interface RichDraft extends M9RuleStageDraft {
  readonly rng: { readonly state: string; readonly stream: number };
  readonly economy: readonly number[];
  readonly commandLog: readonly string[];
  readonly revision: number;
}

function character(characterId: string, overrides: Partial<M9RuleCharacterView> = {}): M9RuleCharacterView {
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

function runStage(
  draft: M9RuleStageDraft,
  rules: readonly M9RuleRecord[],
  monthIndex: number,
  monthlyId: string,
  retainedMonthEvents: readonly { type: string; monthIndex: number }[],
): { result: M9RuleStageResult; pushed: M9RuleFiredEventDraft[] } {
  const pushed: M9RuleFiredEventDraft[] = [];
  const push: M9RuleEventPush = (_type, event) => { pushed.push(event); };
  const result = runM9RuleStage({
    draft,
    monthIndex,
    monthlyId,
    retainedMonthEvents,
    ruleSet: { rules },
    registry: REGISTRY,
    push,
  });
  return { result, pushed };
}

const opArb = fc.constantFrom(...OPS);
const traitArb = fc.constantFrom(...TRAIT_IDS);
const meterArb = fc.constantFrom('m9-test:meter-a', 'm9-test:meter-b');

const predicateArb: fc.Arbitrary<M9Predicate> = fc.tuple(fc.oneof(
  fc.constant<M9Predicate>({ kind: 'character.living' }),
  fc.constant<M9Predicate>({ kind: 'character.controlled' }),
  traitArb.map((traitId): M9Predicate => ({ kind: 'character.hasTrait', traitId })),
  fc.tuple(opArb, fc.integer({ min: 0, max: 12 }))
    .map(([op, value]): M9Predicate => ({ kind: 'character.meter', meterId: 'm9-test:meter-a', op, value })),
  fc.tuple(opArb, fc.integer({ min: 0, max: 30 }))
    .map(([op, value]): M9Predicate => ({ kind: 'world.monthIndex', op, value })),
  fc.tuple(opArb, fc.integer({ min: 0, max: 5 }))
    .map(([op, value]): M9Predicate => ({ kind: 'rule.fires', op, value })),
), fc.boolean()).map(([predicate, negate]): M9Predicate =>
  (negate ? { ...predicate, negate: true } as M9Predicate : predicate));

const effectArb: fc.Arbitrary<M9Effect> = fc.oneof(
  traitArb.map((traitId): M9Effect => ({ kind: 'trait.add', traitId })),
  traitArb.map((traitId): M9Effect => ({ kind: 'trait.remove', traitId })),
  fc.tuple(meterArb, fc.integer({ min: -1_000, max: 1_000 }))
    .map(([meterId, delta]): M9Effect => ({ kind: 'meter.add', meterId, delta })),
);

const choiceArb: fc.Arbitrary<M9RuleChoice> = fc.record({
  choiceId: fc.constantFrom('alpha', 'beta', 'gamma', 'delta'),
  weights: fc.integer({ min: 0, max: M9_MAX_WEIGHT_BP })
    .map((needBP) => ({ needBP, costBP: M9_MAX_WEIGHT_BP - needBP })),
  cost: fc.array(
    fc.record({ meterId: meterArb, amount: fc.integer({ min: 1, max: 12 }) }),
    { maxLength: 1 },
  ),
  when: fc.array(predicateArb, { maxLength: 1 }),
  effects: fc.array(effectArb, { maxLength: M9_MAX_EFFECTS_PER_CHOICE }),
});

const triggerArb: fc.Arbitrary<M9Trigger> = fc.oneof(
  fc.constant<M9Trigger>({ kind: 'monthly' }),
  fc.constant<M9Trigger>({ kind: 'event', eventTypes: ['character_born', 'character_died'] }),
);

const ruleArb: fc.Arbitrary<M9RuleRecord> = fc.record({
  ruleId: fc.constantFrom(...RULE_IDS),
  trigger: triggerArb,
  appliesTo: fc.constantFrom('living_characters' as const, 'controlled_character' as const),
  conditions: fc.array(predicateArb, { maxLength: 2 }),
  choices: fc.array(choiceArb, { minLength: 1, maxLength: 4 }),
  maxFiresPerWorld: fc.integer({ min: 1, max: 5 }),
}).map(({ ruleId, trigger, appliesTo, conditions, choices, maxFiresPerWorld }): M9RuleRecord => {
  const seen = new Set<string>();
  let unique = choices.filter((choice) => {
    if (seen.has(choice.choiceId)) return false;
    seen.add(choice.choiceId);
    return true;
  });
  if (unique.length === 0) unique = [{ choiceId: 'alpha', weights: { needBP: M9_MAX_WEIGHT_BP, costBP: 0 }, effects: [] }];
  if (unique.every((choice) => choice.effects.length === 0)) {
    unique = unique.map((choice, index) => (index === 0
      ? { ...choice, effects: [{ kind: 'trait.add' as const, traitId: 'm9-test:trait-a' }] }
      : choice));
  }
  return {
    ruleId,
    definition: {
      labelKey: 'm9.test.rule.label',
      trigger,
      appliesTo,
      capabilities: ['read:frozen', 'write:traits', 'write:meters', 'emit:events'],
      conditions,
      choices: unique,
      maxFiresPerWorld,
    },
  };
});

const rulesArb: fc.Arbitrary<M9RuleRecord[]> = fc.array(ruleArb, { minLength: 1, maxLength: 2 }).map((rules) => {
  const seen = new Set<string>();
  const unique = rules.filter((rule) => {
    if (seen.has(rule.ruleId)) return false;
    seen.add(rule.ruleId);
    return true;
  });
  return unique.length === 0 ? [makeRule('m9-test:rule-a')] : unique;
});

interface StageFixture {
  readonly draft: RichDraft;
  readonly monthIndex: number;
  readonly monthlyId: string;
  readonly retainedMonthEvents: readonly { type: string; monthIndex: number }[];
  readonly rules: readonly M9RuleRecord[];
}

const charArb = fc.record({
  characterId: fc.constantFrom(...CHAR_IDS),
  status: fc.constantFrom<'living' | 'deceased'>('living', 'living', 'deceased'),
  ageMonths: fc.integer({ min: 0, max: 200 }),
  bloodlineId: fc.constantFrom<string | null>('shinobi-m5:bloodline-1', null),
});

const fixtureArb: fc.Arbitrary<StageFixture> = fc.record({
  monthIndex: fc.integer({ min: 1, max: 30 }),
  charRecords: fc.array(charArb, { minLength: 1, maxLength: 4 }),
  controlledCharacterId: fc.constantFrom<string | null>(...CHAR_IDS, null),
  traitsByChar: fc.dictionary(fc.constantFrom(...CHAR_IDS), fc.uniqueArray(traitArb, { minLength: 1, maxLength: 4 }), { maxKeys: 3 }),
  meterAByChar: fc.dictionary(fc.constantFrom(...CHAR_IDS), fc.integer({ min: 0, max: 10 }), { maxKeys: 3 }),
  meterBByChar: fc.dictionary(fc.constantFrom(...CHAR_IDS), fc.integer({ min: 0, max: 1_000 }), { maxKeys: 3 }),
  rules: rulesArb,
  retained: fc.array(
    fc.record({
      type: fc.constantFrom('character_born', 'character_died', 'rule_fired'),
      offset: fc.constantFrom(0, 1),
    }),
    { maxLength: 3 },
  ),
  monthlyId: fc.constantFrom('cmd_advance_001', 'cmd_advance_002'),
  rngState: fc.string({ minLength: 16, maxLength: 16 }),
  rngStream: fc.integer({ min: 0, max: 100 }),
  economy: fc.array(fc.integer({ min: -10, max: 10 }), { maxLength: 3 }),
  commandLog: fc.array(fc.string({ maxLength: 8 }), { maxLength: 3 }),
  revision: fc.integer({ min: 0, max: 50 }),
}).map((raw): StageFixture => {
  const seen = new Set<string>();
  const chars = raw.charRecords.filter((entry) => {
    if (seen.has(entry.characterId)) return false;
    seen.add(entry.characterId);
    return true;
  }).map((entry): M9RuleCharacterView => character(entry.characterId, {
    status: entry.status,
    ageMonths: entry.ageMonths,
    bloodlineId: entry.bloodlineId,
  }));
  const charIds = new Set(chars.map((entry) => entry.characterId));
  const traitIdsByCharacterId: Record<string, string[]> = {};
  for (const [characterId, traits] of Object.entries(raw.traitsByChar)) {
    if (!charIds.has(characterId)) continue;
    traitIdsByCharacterId[characterId] = [...new Set(traits)].sort(compareStableIds);
  }
  const metersByCharacterId: Record<string, Record<string, number>> = {};
  for (const characterId of charIds) {
    const meters: Record<string, number> = {};
    if (Object.hasOwn(raw.meterAByChar, characterId)) meters['m9-test:meter-a'] = raw.meterAByChar[characterId]!;
    if (Object.hasOwn(raw.meterBByChar, characterId)) meters['m9-test:meter-b'] = raw.meterBByChar[characterId]!;
    if (Object.keys(meters).length > 0) metersByCharacterId[characterId] = meters;
  }
  const draft: RichDraft = {
    clock: { monthIndex: raw.monthIndex },
    characters: chars,
    politics: { controlledCharacterId: raw.controlledCharacterId, memberships: [] },
    civics: { knowledge: [] },
    supernatural: { artifacts: [], awakened: [] },
    rules: { traitIdsByCharacterId, metersByCharacterId, ruleFireCounts: {} },
    rng: { state: raw.rngState, stream: raw.rngStream },
    economy: raw.economy,
    commandLog: raw.commandLog,
    revision: raw.revision,
  };
  return {
    draft,
    monthIndex: raw.monthIndex,
    monthlyId: raw.monthlyId,
    retainedMonthEvents: raw.retained.map((entry) => ({
      type: entry.type,
      monthIndex: raw.monthIndex - entry.offset,
    })),
    rules: raw.rules,
  };
});

describe('M9 rule stage properties (design §4.2 I-32/I-38, §5.5)', () => {
  it('only writes draft.rules, is deterministic and keeps every I-32/state bound', () => {
    let observedFires = 0;
    fc.assert(fc.property(fixtureArb, (fixture) => {
      const before = structuredClone(fixture.draft);
      const first = runStage(
        fixture.draft,
        fixture.rules,
        fixture.monthIndex,
        fixture.monthlyId,
        fixture.retainedMonthEvents,
      );

      // I-38: every frozen slice outside `rules` is structuredClone deep-equal.
      for (const key of [
        'clock', 'characters', 'politics', 'civics', 'supernatural', 'rng',
        'economy', 'commandLog', 'revision',
      ] as const) {
        expect(structuredClone(fixture.draft[key]), key).toEqual(before[key]);
      }

      // Determinism on a fresh clone of the initial draft.
      const replayDraft = structuredClone(before);
      const replay = runStage(
        replayDraft,
        fixture.rules,
        fixture.monthIndex,
        fixture.monthlyId,
        fixture.retainedMonthEvents,
      );
      expect(replay.result).toEqual(first.result);
      expect(replay.pushed).toEqual(first.pushed);
      expect(replayDraft.rules).toEqual(fixture.draft.rules);

      if (first.result.status === 'rejected') {
        // Whole-month atomic rejection: no state change, no pushed events.
        expect(fixture.draft).toEqual(before);
        expect(first.pushed).toEqual([]);
        expect(['RULE_FIRE_LIMIT', 'RULE_EVALUATION_LIMIT', 'RULE_STATE_LIMIT']).toContain(first.result.code);
        expect(first.result.message).toContain(`[${first.result.code}]`);
        return;
      }

      expect(first.pushed).toHaveLength(first.result.firedCount);
      observedFires += first.result.firedCount;
      expect(first.result.firedCount).toBeLessThanOrEqual(M9Types.M9_RULE_MONTHLY_CAP);
      expect(first.result.steps).toBeLessThanOrEqual(M9Types.M9_RULE_STEP_CAP_PER_MONTH);
      expect(M9Types.m9RulesStateSchema.safeParse(fixture.draft.rules).success).toBe(true);

      const rulesById = new Map(fixture.rules.map((rule) => [rule.ruleId, rule.definition]));
      const firesByRule = new Map<string, number>();
      for (const [index, event] of first.pushed.entries()) {
        const parsed = M9Types.ruleFiredEventSchema.safeParse({
          ...event,
          eventFormatVersion: M9Types.M9_EVENT_FORMAT_VERSION,
          id: `evt_${String(index + 1).padStart(6, '0')}`,
          sequence: index + 1,
        });
        expect(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues)).toBe(true);
        const definition = rulesById.get(event.payload.ruleId);
        expect(definition, event.payload.ruleId).toBeDefined();
        expect(definition!.choices.some((choice) => choice.choiceId === event.payload.choiceId)).toBe(true);
        expect(event.commandExecutionId).toBe(fixture.monthlyId);
        expect(event.monthIndex).toBe(fixture.monthIndex);
        expect(event.payload.scoreBP).toBeGreaterThanOrEqual(0);
        expect(event.payload.scoreBP).toBeLessThanOrEqual(10_000);
        expect(event.payload.outcomes.traitsAdded.every((traitId, position) =>
          position === 0 || compareStableIds(event.payload.outcomes.traitsAdded[position - 1]!, traitId) < 0)).toBe(true);
        expect(event.payload.outcomes.traitsRemoved.every((traitId, position) =>
          position === 0 || compareStableIds(event.payload.outcomes.traitsRemoved[position - 1]!, traitId) < 0)).toBe(true);
        for (const [changeIndex, change] of event.payload.outcomes.meterChanges.entries()) {
          expect(change.before).not.toBe(change.after);
          const def = METER_DEFS.get(change.meterId as 'm9-test:meter-a' | 'm9-test:meter-b');
          expect(def).toBeDefined();
          expect(change.before).toBeGreaterThanOrEqual(def!.min);
          expect(change.before).toBeLessThanOrEqual(def!.max);
          expect(change.after).toBeGreaterThanOrEqual(def!.min);
          expect(change.after).toBeLessThanOrEqual(def!.max);
          if (changeIndex > 0) {
            expect(compareStableIds(event.payload.outcomes.meterChanges[changeIndex - 1]!.meterId, change.meterId)).toBe(-1);
          }
        }
        firesByRule.set(event.payload.ruleId, (firesByRule.get(event.payload.ruleId) ?? 0) + 1);
      }

      // I-32: ruleFireCounts equals the month's rule_fired counts and stays within maxFiresPerWorld.
      for (const rule of fixture.rules) {
        const fires = firesByRule.get(rule.ruleId) ?? 0;
        expect(fixture.draft.rules.ruleFireCounts[rule.ruleId] ?? 0).toBe(fires);
        expect(fires).toBeLessThanOrEqual(rule.definition.maxFiresPerWorld);
      }
      for (const [ruleId, count] of Object.entries(fixture.draft.rules.ruleFireCounts)) {
        expect(rulesById.has(ruleId)).toBe(true);
        expect(count).toBeGreaterThanOrEqual(0);
      }

      // Trait and meter bounds hold after every accepted stage.
      const traitKeys = new Set(Object.keys(fixture.draft.rules.traitIdsByCharacterId));
      for (const key of traitKeys) {
        expect(fixture.draft.characters.some((entry) => entry.characterId === key)).toBe(true);
        const traits = fixture.draft.rules.traitIdsByCharacterId[key]!;
        expect(traits.length).toBeLessThanOrEqual(8);
        expect(traits.length).toBeGreaterThanOrEqual(1);
        expect([...traits].sort(compareStableIds)).toEqual(traits);
        expect(new Set(traits).size).toBe(traits.length);
      }
      for (const [characterId, meters] of Object.entries(fixture.draft.rules.metersByCharacterId)) {
        expect(fixture.draft.characters.some((entry) => entry.characterId === characterId)).toBe(true);
        const entries = Object.entries(meters);
        expect(entries.length).toBeLessThanOrEqual(8);
        for (const [meterId, value] of entries) {
          const def = METER_DEFS.get(meterId as 'm9-test:meter-a' | 'm9-test:meter-b');
          expect(def).toBeDefined();
          expect(Number.isInteger(value)).toBe(true);
          expect(value).toBeGreaterThanOrEqual(def!.min);
          expect(value).toBeLessThanOrEqual(def!.max);
        }
      }
    }));
    // Non-vacuous: generated fixtures must actually exercise firing runs.
    expect(observedFires).toBeGreaterThan(0);
  });

  it('reaches both accepted and RULE_FIRE_LIMIT outcomes as the fire count crosses 32', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 40 }), (count) => {
      const chars = Array.from({ length: count }, (_, index) =>
        character(`character_${String(index + 1).padStart(4, '0')}`));
      const draft: RichDraft = {
        clock: { monthIndex: 5 },
        characters: chars,
        politics: { controlledCharacterId: null, memberships: [] },
        civics: { knowledge: [] },
        supernatural: { artifacts: [], awakened: [] },
        rules: emptyRules(),
        rng: { state: '0123456789abcdef', stream: 1 },
        economy: [],
        commandLog: [],
        revision: 0,
      };
      const before = structuredClone(draft);
      const { result, pushed } = runStage(draft, [makeRule('m9-test:rule-a', { maxFiresPerWorld: 100 })], 5, 'cmd_advance_001', []);
      if (count <= 32) {
        expect(result.status).toBe('ok');
        if (result.status === 'ok') expect(result.firedCount).toBe(count);
        expect(pushed).toHaveLength(count);
      } else {
        expect(result.status).toBe('rejected');
        if (result.status === 'rejected') {
          expect(result.code).toBe('RULE_FIRE_LIMIT');
          expect(result.firedCount).toBe(32);
        }
        expect(pushed).toEqual([]);
        expect(draft).toEqual(before);
      }
    }));
  });

  it('reaches both accepted and RULE_STATE_LIMIT outcomes on the 9th trait', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 8 }), (prior) => {
      const draft: RichDraft = {
        clock: { monthIndex: 5 },
        characters: [character('character_0001')],
        politics: { controlledCharacterId: 'character_0001', memberships: [] },
        civics: { knowledge: [] },
        supernatural: { artifacts: [], awakened: [] },
        rules: {
          traitIdsByCharacterId: prior === 0
            ? {}
            : { character_0001: Array.from({ length: prior }, (_, index) => `m9-test:trait-${index + 1}`) },
          metersByCharacterId: {},
          ruleFireCounts: {},
        },
        rng: { state: '0123456789abcdef', stream: 1 },
        economy: [],
        commandLog: [],
        revision: 0,
      };
      const before = structuredClone(draft);
      const rule = makeRule('m9-test:rule-a', {
        choices: [{
          choiceId: 'act',
          weights: { needBP: M9_MAX_WEIGHT_BP, costBP: 0 },
          effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-new' }],
        }],
      });
      const { result, pushed } = runStage(draft, [rule], 5, 'cmd_advance_001', []);
      if (prior < 8) {
        expect(result.status).toBe('ok');
        expect(pushed).toHaveLength(1);
        expect(draft.rules.traitIdsByCharacterId.character_0001).toContain('m9-test:trait-new');
      } else {
        expect(result.status).toBe('rejected');
        if (result.status === 'rejected') expect(result.code).toBe('RULE_STATE_LIMIT');
        expect(pushed).toEqual([]);
        expect(draft).toEqual(before);
      }
    }));
  });

  it('reaches both accepted and RULE_EVALUATION_LIMIT outcomes at the injected step cap', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 6 }), (cap) => {
      const rule = makeRule('m9-test:rule-a', {
        conditions: [
          { kind: 'world.monthIndex', op: 'gte', value: 0 },
          { kind: 'world.monthIndex', op: 'gte', value: 0 },
        ],
      });
      const char: M9RuleCharacterView = character('character_0001');
      const projection = {
        monthIndex: 5,
        controlledCharacterId: null,
        characters: [char],
        memberships: [],
        knowledge: [],
        artifacts: [],
        awakened: [],
        rules: emptyRules(),
      };
      const steps = createRuleStepCounter(cap);
      const result = evaluateRule({
        rule,
        character: char,
        context: {
          state: projection,
          meters: new Map([
            ['m9-test:meter-a', { meterId: 'm9-test:meter-a', min: 0, max: 10, initial: 3 }],
            ['m9-test:meter-b', { meterId: 'm9-test:meter-b', min: 0, max: 1_000, initial: 1_000 }],
          ]),
          ruleId: rule.ruleId,
          resolveProvinceId: (locationId) => locationId,
        },
        steps,
      });
      if (cap >= 3) {
        expect(result.kind).toBe('fired');
        expect(steps.steps).toBe(3);
      } else {
        expect(result.kind).toBe('rejected');
        if (result.kind === 'rejected') expect(result.code).toBe('RULE_EVALUATION_LIMIT');
        expect(steps.steps).toBe(cap + 1);
      }
    }));
  });
});
