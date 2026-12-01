import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { commandSchema } from '../../src/simulation/core/commands';
import { createM1Registry, m2RulesDataSchema } from '../../src/simulation/core/registry';
import { M2_RULES_BASELINE } from '../../src/simulation/core/m2Rules';
import { worldEventSchema } from '../../src/simulation/core/types';

const commandBase = {
  actorId: 'player_abc123',
  expectedRevision: 0,
};

const versionTwoEvents = [
  {
    type: 'character_born',
    payload: { characterId: 'character_abc123', templateId: 'm2:child', locationId: 'm2:home' },
    participants: ['character_abc123'],
    causalRefs: [],
  },
  {
    type: 'parentage_established',
    payload: { childId: 'character_abc123', biologicalParentIds: ['character_def456'], socialParentIds: [] },
    participants: ['character_abc123', 'character_def456'],
    causalRefs: [],
  },
  {
    type: 'relationship_changed',
    payload: {
      fromId: 'character_abc123', toId: 'character_def456',
      before: { trust: 0, affection: 0, fear: 0, obligation: 0, rivalry: 0 },
      after: { trust: 50, affection: 0, fear: 0, obligation: 25, rivalry: 0 },
      causalEventIds: ['evt_000001'],
    },
    participants: ['character_abc123', 'character_def456'],
    causalRefs: ['evt_000001'],
  },
  {
    type: 'relationship_effect_skipped',
    payload: { fromId: 'character_abc123', toId: 'character_def456', dimensions: ['trust'], reason: 'RELATIONSHIP_CAP', sourceEventId: 'evt_000001' },
    participants: ['character_abc123', 'character_def456'],
    causalRefs: ['evt_000001'],
  },
  {
    type: 'education_started',
    payload: { activityId: 'activity_abc123', teacherId: 'character_abc123', learnerId: 'character_def456', skillId: 'm2:ninjutsu', durationMonths: 12 },
    participants: ['character_abc123', 'character_def456'],
    causalRefs: [],
  },
  {
    type: 'education_progressed',
    payload: { activityId: 'activity_abc123', teacherId: 'character_abc123', learnerId: 'character_def456', skillId: 'm2:ninjutsu', xpDelta: 37, xpTotal: 37, remainingMonths: 11 },
    participants: ['character_abc123', 'character_def456'],
    causalRefs: ['evt_000001'],
  },
  {
    type: 'education_completed',
    payload: { activityId: 'activity_abc123', teacherId: 'character_abc123', learnerId: 'character_def456', skillId: 'm2:ninjutsu', outcome: 'completed', goalId: 'goal_abc123' },
    participants: ['character_abc123', 'character_def456'],
    causalRefs: ['evt_000001'],
  },
  {
    type: 'mentor_link_skipped',
    payload: { teacherId: 'character_abc123', learnerId: 'character_def456', educationEventId: 'evt_000001', reason: 'MENTOR_LINK_CAP' },
    participants: ['character_abc123', 'character_def456'],
    causalRefs: ['evt_000001'],
  },
  {
    type: 'character_died',
    payload: { characterId: 'character_abc123', deathMonthIndex: 12, cause: 'age', cancelledGoalIds: [], endedActivityIds: [], wasFocused: true },
    participants: ['character_abc123'],
    causalRefs: [],
  },
  {
    type: 'activity_interrupted',
    payload: { activityId: 'activity_abc123', actorId: 'character_abc123', reason: 'teacher_died' },
    participants: ['character_abc123', 'character_def456'],
    causalRefs: ['evt_000001'],
  },
  {
    type: 'legacy_focus_changed',
    payload: { previousId: 'character_abc123', currentId: 'character_def456', reason: 'succession' },
    participants: ['character_abc123', 'character_def456'],
    causalRefs: ['evt_000001'],
  },
] as const;

describe('M2 command schema', () => {
  it('accepts the explicit birth command shape', () => {
    expect(commandSchema.safeParse({
      ...commandBase,
      commandId: 'm2-birth-1',
      kind: 'create_birth',
      payload: {
        templateId: 'm2:child',
        locationId: 'm2:home',
        biologicalParentIds: ['character_abc123'],
        socialParentIds: [],
      },
    }).success).toBe(true);
  });

  it('accepts the teaching-start command shape', () => {
    expect(commandSchema.safeParse({
      ...commandBase,
      commandId: 'm2-teach-1',
      kind: 'start_teaching',
      payload: { teacherId: 'character_abc123', learnerId: 'character_def456', skillId: 'm2:ninjutsu' },
    }).success).toBe(true);
  });

  it('accepts focus selection and observer mode', () => {
    for (const characterId of ['character_abc123', null]) {
      expect(commandSchema.safeParse({
        ...commandBase,
        commandId: characterId === null ? 'm2-focus-observer' : 'm2-focus-character',
        kind: 'set_focus',
        payload: { characterId },
      }).success).toBe(true);
    }
  });

  it('accepts the important-events advance policy', () => {
    expect(commandSchema.safeParse({
      ...commandBase,
      commandId: 'm2-advance-important-events',
      kind: 'advance',
      payload: { months: 12, interruptionPolicy: 'important-events' },
    }).success).toBe(true);
  });
});

describe('M2 versioned rules content', () => {
  it('pins the approved M2 rules into the core content manifest', () => {
    const registry = createM1Registry();
    const rules = registry.get('core:m2-rules');

    expect(rules).toEqual({
      id: 'core:m2-rules',
      kind: 'm2_rules',
      version: 'm2-rules-v1',
      data: M2_RULES_BASELINE,
    });
    expect(registry.manifest().packs).toContainEqual(expect.objectContaining({ id: 'core' }));
  });

  it('rejects generated mortality tables that are not in ascending age order', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 50_000 }),
      fc.integer({ min: 1, max: 50_000 }),
      (earlier, gap) => {
        const later = earlier + gap;
        const result = m2RulesDataSchema.safeParse({
          ...M2_RULES_BASELINE,
          mortalityBands: [
            { maxAgeMonthsExclusive: later, hazardBP: 0 },
            { maxAgeMonthsExclusive: earlier, hazardBP: 1 },
            { maxAgeMonthsExclusive: null, hazardBP: 2 },
          ],
        });
        expect(result.success).toBe(false);
      },
    ), { seed: 20261130, numRuns: 100 });
  });

  it('requires generated finite mortality tables to end with an open-ended band', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 100_000 }),
      fc.integer({ min: 0, max: 10_000 }),
      (cutoff, hazardBP) => {
        const result = m2RulesDataSchema.safeParse({
          ...M2_RULES_BASELINE,
          mortalityBands: [{ maxAgeMonthsExclusive: cutoff, hazardBP }],
        });
        expect(result.success).toBe(false);
      },
    ), { seed: 20261130, numRuns: 100 });
  });

  it('rejects generated mutation probabilities above one', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 1000 }),
      fc.integer({ min: 1, max: 1000 }),
      (denominator, excess) => {
        const result = m2RulesDataSchema.safeParse({
          ...M2_RULES_BASELINE,
          mutationNumerator: denominator + excess,
          mutationDenominator: denominator,
        });
        expect(result.success).toBe(false);
      },
    ), { seed: 20261130, numRuns: 100 });
  });
});

describe('M2 objective event schema', () => {
  it.each(versionTwoEvents)('accepts the version-2 $type event payload', (event) => {
    expect(worldEventSchema.safeParse({
      eventFormatVersion: 2,
      id: 'evt_000002',
      monthIndex: 1,
      sequence: 2,
      ...event,
      visibility: 'objective',
    }).success).toBe(true);
  });

  it('keeps M1 month events valid as version 1', () => {
    expect(worldEventSchema.safeParse({
      eventFormatVersion: 1,
      id: 'evt_000002',
      monthIndex: 1,
      sequence: 2,
      type: 'month_advanced',
      participants: [],
      causalRefs: [],
      visibility: 'objective',
      payload: { year: 1, month: 2, pulse: 1 },
    }).success).toBe(true);
  });

  it('rejects a version-2 event with an out-of-contract payload field', () => {
    const event = versionTwoEvents[0]!;
    expect(worldEventSchema.safeParse({
      eventFormatVersion: 2,
      id: 'evt_000002',
      monthIndex: 1,
      sequence: 2,
      ...event,
      visibility: 'objective',
      payload: { ...event.payload, debugText: 'not part of the objective schema' },
    }).success).toBe(false);
  });

  it('accepts generated directed relationship records within the approved integer bounds', () => {
    fc.assert(fc.property(
      fc.array(fc.integer({ min: -10000, max: 10000 }), { minLength: 5, maxLength: 5 }),
      ([trust, affection, fear, obligation, rivalry]) => {
        const event = {
          eventFormatVersion: 2,
          id: 'evt_000002',
          monthIndex: 1,
          sequence: 2,
          type: 'relationship_changed',
          participants: ['character_abc123', 'character_def456'],
          causalRefs: ['evt_000001'],
          visibility: 'objective',
          payload: {
            fromId: 'character_abc123',
            toId: 'character_def456',
            before: { trust: 0, affection: 0, fear: 0, obligation: 0, rivalry: 0 },
            after: { trust, affection, fear, obligation, rivalry },
            causalEventIds: ['evt_000001'],
          },
        };
        expect(worldEventSchema.safeParse(event).success).toBe(true);
      },
    ), { seed: 20261129, numRuns: 100 });
  });
});
