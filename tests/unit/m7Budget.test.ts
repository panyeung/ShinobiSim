import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  M6_BUDGET_SOURCE_CLASSES,
  M6_CAPTIVITY_CAP,
  M6_CLAN_LEADERSHIP_CAP,
  M6_COMBAT_CAP,
  M6_CONTRACT_MONTHLY_CAP,
  M6_ECONOMY_MONTHLY_CAP,
  M6_HEALTH_MONTHLY_CAP,
  M6_INHERITED_PIPELINE_CAP,
  M6_INSTITUTION_MONTHLY_CAP,
  M6_KNOWLEDGE_MONTHLY_CAP,
  M6_NATION_MONTHLY_CAP,
  M6_PLAYER_ACTION_CAP,
  M6_POLITICS_MONTHLY_CAP,
  M6_PUBLIC_COMMAND_CAP,
  M6_PUBLIC_COMMAND_ENCOUNTER_CAP,
  M6_PUBLIC_COMMAND_MONTH_ZERO_CAP,
  M6_SANDBOX_CAP,
  M6_VILLAGE_MONTHLY_CAP,
  M6_WAR_MONTHLY_CAP,
  checkM6EventBudget,
  type M6BudgetEmission,
  type M6BudgetSource,
} from '../../src/simulation/core/m6Budget';
import {
  M7_BUDGET_SOURCE_CLASSES,
  M7_EVENT_BUDGET_CLASSES,
  M7_MONTHLY_CLASS_CAPS,
  checkM7EventBudget,
  currentMonthBudgetCounts,
  isM7BudgetClassAllowedForSource,
  type M7BudgetClass,
  type M7BudgetEmission,
  type M7BudgetSource,
} from '../../src/simulation/core/m7Budget';
import * as M7Types from '../../src/simulation/core/m7Types';
import { M7_COMMAND_EVENT_CAPS } from '../../src/simulation/core/m7Commands';

const M6_SOURCES: readonly M6BudgetSource[] = [
  'ordinary_command', 'player_action_command', 'sandbox_command', 'combat_command',
  'captivity_command', 'advance', 'initialization', 'migration',
];

const NEW_MONTHLY_CLASSES = [
  'ruin_monthly', 'artifact_monthly', 'creature_monthly', 'pact_monthly',
  'realm_monthly', 'breakthrough_monthly',
] as const;

const NEW_CLASS_CAPS: Record<(typeof NEW_MONTHLY_CLASSES)[number], number> = {
  ruin_monthly: M7Types.M7_RUIN_MONTHLY_CAP,
  artifact_monthly: M7Types.M7_ARTIFACT_MONTHLY_CAP,
  creature_monthly: M7Types.M7_CREATURE_MONTHLY_CAP,
  pact_monthly: M7Types.M7_PACT_MONTHLY_CAP,
  realm_monthly: M7Types.M7_REALM_MONTHLY_CAP,
  breakthrough_monthly: M7Types.M7_BREAKTHROUGH_MONTHLY_EVENTS_CAP,
};

const item = (
  budgetClass: M7BudgetEmission['budgetClass'],
  source: M7BudgetEmission['source'],
  commandExecutionId: string | null,
  contractId: string | null = null,
  settlementId: string | null = null,
): M7BudgetEmission => ({ budgetClass, source, commandExecutionId, contractId, settlementId });

const monthOpen = (settlementCount = 6): M7BudgetEmission[] => [
  item('inherited_pipeline', 'advance', 'advance'),
  ...Array.from({ length: settlementCount }, (_, index) =>
    item('economy_monthly', 'advance', 'advance', null, `settlement_${index}`)),
];

const check = (emissions: M7BudgetEmission[], monthIndex = 1, extra: {
  unclassifiedLegacyEvents?: number;
  migrationSourceMonthEventCount?: number;
} = {}) => checkM7EventBudget({
  monthIndex,
  historyComplete: true,
  unclassifiedLegacyEvents: extra.unclassifiedLegacyEvents ?? 0,
  ...(extra.migrationSourceMonthEventCount === undefined
    ? {}
    : { migrationSourceMonthEventCount: extra.migrationSourceMonthEventCount }),
  emissions,
});

describe('M7 event budget frozen arithmetic (§6.2)', () => {
  it('recomputes the whole §6.2 table from first principles', () => {
    expect(M7Types.M7_RUIN_MONTHLY_CAP).toBe(12);
    expect(M7Types.M7_RUIN_MONTHLY_CAP).toBe(M7Types.M7_RUIN_COUNT * 3);
    expect(M7Types.M7_ARTIFACT_MONTHLY_CAP).toBe(8);
    expect(M7Types.M7_ARTIFACT_MONTHLY_CAP).toBe(M7Types.M7_MAX_ARTIFACTS);
    expect(M7Types.M7_CREATURE_MONTHLY_CAP).toBe(8);
    expect(M7Types.M7_CREATURE_MONTHLY_CAP).toBe(M7Types.M7_MAX_CREATURES * 2);
    expect(M7Types.M7_PACT_MONTHLY_CAP).toBe(24);
    expect(M7Types.M7_PACT_MONTHLY_CAP).toBe(M7Types.M7_MAX_ACTIVE_PACTS * 3);
    expect(M7Types.M7_REALM_MONTHLY_CAP).toBe(4);
    expect(M7Types.M7_BREAKTHROUGH_MONTHLY_EVENTS_CAP).toBe(13);
    expect(M7Types.M7_BREAKTHROUGH_MONTHLY_EVENTS_CAP).toBe(
      M7Types.M7_BREAKTHROUGH_MONTHLY_CAP + M7Types.M7_MAX_AWAKENED_BEINGS * 2,
    );

    // The 18 inherited classes are byte-identical to the frozen M6 caps.
    expect(M7Types.M7_INHERITED_PIPELINE_CAP).toBe(M6_INHERITED_PIPELINE_CAP);
    expect(M7Types.M7_ECONOMY_MONTHLY_CAP).toBe(M6_ECONOMY_MONTHLY_CAP);
    expect(M7Types.M7_CONTRACT_MONTHLY_CAP).toBe(M6_CONTRACT_MONTHLY_CAP);
    expect(M7Types.M7_POLITICS_MONTHLY_CAP).toBe(M6_POLITICS_MONTHLY_CAP);
    expect(M7Types.M7_PUBLIC_COMMAND_CAP).toBe(M6_PUBLIC_COMMAND_CAP);
    expect(M7Types.M7_COMBAT_CAP).toBe(M6_COMBAT_CAP);
    expect(M7Types.M7_CAPTIVITY_CAP).toBe(M6_CAPTIVITY_CAP);
    expect(M7Types.M7_HEALTH_MONTHLY_CAP).toBe(M6_HEALTH_MONTHLY_CAP);
    expect(M7Types.M7_CLAN_LEADERSHIP_CAP).toBe(M6_CLAN_LEADERSHIP_CAP);
    expect(M7Types.M7_SANDBOX_CAP).toBe(M6_SANDBOX_CAP);
    expect(M7Types.M7_PLAYER_ACTION_CAP).toBe(M6_PLAYER_ACTION_CAP);
    expect(M7Types.M7_INSTITUTION_MONTHLY_CAP).toBe(M6_INSTITUTION_MONTHLY_CAP);
    expect(M7Types.M7_VILLAGE_MONTHLY_CAP).toBe(M6_VILLAGE_MONTHLY_CAP);
    expect(M7Types.M7_KNOWLEDGE_MONTHLY_CAP).toBe(M6_KNOWLEDGE_MONTHLY_CAP);
    expect(M7Types.M7_NATION_MONTHLY_CAP).toBe(M6_NATION_MONTHLY_CAP);
    expect(M7Types.M7_WAR_MONTHLY_CAP).toBe(M6_WAR_MONTHLY_CAP);

    const inheritedSum = M6_INHERITED_PIPELINE_CAP + M6_ECONOMY_MONTHLY_CAP
      + M6_CONTRACT_MONTHLY_CAP + M6_POLITICS_MONTHLY_CAP + M6_PUBLIC_COMMAND_CAP
      + M6_COMBAT_CAP + M6_CAPTIVITY_CAP + M6_HEALTH_MONTHLY_CAP + M6_CLAN_LEADERSHIP_CAP
      + M6_SANDBOX_CAP + M6_PLAYER_ACTION_CAP + M6_INSTITUTION_MONTHLY_CAP
      + M6_VILLAGE_MONTHLY_CAP + M6_KNOWLEDGE_MONTHLY_CAP + M6_NATION_MONTHLY_CAP
      + M6_WAR_MONTHLY_CAP;
    expect(inheritedSum).toBe(2_018);
    const newSum = 12 + 8 + 8 + 24 + 4 + 13;
    expect(newSum).toBe(69);
    expect(M7Types.M7_INDEPENDENT_CLASS_CAP_SUM).toBe(inheritedSum + newSum);
    expect(M7Types.M7_INDEPENDENT_CLASS_CAP_SUM).toBe(2_087);
    expect(M7Types.M7_ENCOUNTER_MONTH_ENVELOPE).toBe(2_087 - 5);
    expect(M7Types.M7_ENCOUNTER_MONTH_ENVELOPE).toBe(2_082);
    expect(M7Types.M7_NO_ENCOUNTER_MONTH_ENVELOPE).toBe(2_087 - 22);
    expect(M7Types.M7_NO_ENCOUNTER_MONTH_ENVELOPE).toBe(2_065);
    expect(M7Types.M7_ENCOUNTER_MONTH_ENVELOPE).toBe(
      M7Types.M7_INDEPENDENT_CLASS_CAP_SUM - M7Types.M7_PUBLIC_COMMAND_CAP
      + M7Types.M7_PUBLIC_COMMAND_ENCOUNTER_CAP,
    );
    expect(M7Types.M7_NO_ENCOUNTER_MONTH_ENVELOPE).toBe(
      M7Types.M7_INDEPENDENT_CLASS_CAP_SUM - M7Types.M7_COMBAT_CAP,
    );
    expect(M7Types.M7_MAX_EVENTS).toBe(2_087 + 32);
    expect(M7Types.M7_MAX_EVENTS).toBe(2_119);
    expect(M7Types.M7_MONTH_EVENT_CAP).toBe(2_119);
    expect(M7Types.M7_MAX_ADVANCE_RESULT_EVENTS).toBe(2_119 * 600);
    expect(M7Types.M7_MAX_ADVANCE_RESULT_EVENTS).toBe(1_271_400);
    expect(M7Types.M7_MAX_INITIALIZATION_EVENTS).toBe(530);
    expect(M7Types.M7_MONTH_ZERO_ENVELOPE).toBe(850);
    expect(M7Types.M7_MAX_MIGRATION_EVENTS).toBe(55);
    expect(M7Types.M7_LEDGER_MONTHLY_CAP).toBe(548);
    expect(M7Types.M7_LEDGER_MONTH_ZERO_CAP).toBe(256);
    expect(M7Types.M7_LEDGER_RETENTION_TAIL_CAP).toBe(1_096);
    expect(M7Types.M7_MAX_LEDGER_ENTRIES).toBe(1_096);
    expect(M7Types.M7_LEDGER_RETENTION_TAIL_CAP).toBe(M7Types.M7_LEDGER_MONTHLY_CAP * 2);
    expect(M7Types.M7_PUBLIC_COMMAND_MONTH_ZERO_CAP).toBe(M6_PUBLIC_COMMAND_MONTH_ZERO_CAP);
    expect(M7Types.M7_PUBLIC_COMMAND_ENCOUNTER_CAP).toBe(M6_PUBLIC_COMMAND_ENCOUNTER_CAP);
  });

  it('freezes 24 classes and an isomorphic source pairing table', () => {
    expect(M7_EVENT_BUDGET_CLASSES).toHaveLength(24);
    expect(new Set(M7_EVENT_BUDGET_CLASSES).size).toBe(24);
    expect(Object.keys(M7_MONTHLY_CLASS_CAPS).sort()).toEqual([...M7_EVENT_BUDGET_CLASSES].sort());
    for (const budgetClass of M7_EVENT_BUDGET_CLASSES) {
      expect(M7_MONTHLY_CLASS_CAPS[budgetClass]).toBeGreaterThan(0);
    }
    expect(Object.keys(M7_BUDGET_SOURCE_CLASSES).sort()).toEqual([...M6_SOURCES].sort());
    for (const source of M6_SOURCES) {
      if (source === 'advance') {
        expect([...M7_BUDGET_SOURCE_CLASSES[source]].sort(), source).toEqual(
          [...M6_BUDGET_SOURCE_CLASSES[source], ...NEW_MONTHLY_CLASSES].sort(),
        );
      } else {
        expect([...M7_BUDGET_SOURCE_CLASSES[source]].sort(), source).toEqual(
          [...M6_BUDGET_SOURCE_CLASSES[source]].sort(),
        );
      }
    }
    for (const budgetClass of NEW_MONTHLY_CLASSES) {
      expect(M7_BUDGET_SOURCE_CLASSES.advance).toContain(budgetClass);
      expect(isM7BudgetClassAllowedForSource('advance', budgetClass)).toBe(true);
      expect(isM7BudgetClassAllowedForSource('ordinary_command', budgetClass)).toBe(false);
    }
    expect(M7_BUDGET_SOURCE_CLASSES.ordinary_command).toEqual(['public_command']);
    expect(M7_BUDGET_SOURCE_CLASSES.initialization).toEqual(['initialization']);
    expect(M7_BUDGET_SOURCE_CLASSES.migration).toEqual(['migration']);
    const covered = new Set(Object.values(M7_BUDGET_SOURCE_CLASSES).flat());
    for (const budgetClass of M7_EVENT_BUDGET_CLASSES) {
      expect(covered.has(budgetClass), budgetClass).toBe(true);
    }
  });

  it('pins each new class cap in the monthly caps table', () => {
    for (const budgetClass of NEW_MONTHLY_CLASSES) {
      expect(M7_MONTHLY_CLASS_CAPS[budgetClass], budgetClass).toBe(NEW_CLASS_CAPS[budgetClass]);
    }
    expect(M7_MONTHLY_CLASS_CAPS.initialization).toBe(M7Types.M7_MAX_INITIALIZATION_EVENTS);
    expect(M7_MONTHLY_CLASS_CAPS.migration).toBe(M7Types.M7_MAX_MIGRATION_EVENTS);
    expect(M7_MONTHLY_CLASS_CAPS.public_command).toBe(M7Types.M7_PUBLIC_COMMAND_CAP);
  });
});

describe('M7 event budget guard', () => {
  it('accepts a legal advance month and the exact cap of every new monthly class', () => {
    expect(check(monthOpen()).ok).toBe(true);
    for (const budgetClass of NEW_MONTHLY_CLASSES) {
      const cap = NEW_CLASS_CAPS[budgetClass];
      const emissions = [
        ...monthOpen(),
        ...Array.from({ length: cap }, () =>
          item(budgetClass, 'advance', 'advance')),
      ];
      expect(check(emissions).ok, `${budgetClass} at ${cap}`).toBe(true);
      const over = [...emissions, item(budgetClass, 'advance', 'advance')];
      expect(check(over), `${budgetClass} over`).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    }
  });

  it('fails closed on unknown classes, mismatched sources, missing advance and malformed input', () => {
    expect(check([...monthOpen(), {
      budgetClass: 'made_up_class' as M7BudgetClass,
      source: 'advance', commandExecutionId: 'advance', contractId: null, settlementId: null,
    }])).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(check([...monthOpen(), item('public_command', 'advance', 'advance')]))
      .toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(check([...monthOpen(), item('ruin_monthly', 'ordinary_command', 'cmd_1')]))
      .toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(check([item('ruin_monthly', 'advance', 'advance')]))
      .toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(checkM7EventBudget({
      monthIndex: 1,
      historyComplete: false,
      unclassifiedLegacyEvents: 0,
      emissions: monthOpen(),
    })).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(checkM7EventBudget({
      monthIndex: -1,
      historyComplete: true,
      unclassifiedLegacyEvents: 0,
      emissions: monthOpen(),
    })).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(check([item('public_command', 'ordinary_command', null)]))
      .toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    // Mismatched source is rejected even when the class is otherwise legal.
    const mismatch = M6_SOURCES.flatMap((source) => M7_EVENT_BUDGET_CLASSES
      .filter((budgetClass) => !M7_BUDGET_SOURCE_CLASSES[source].includes(budgetClass))
      .slice(0, 1)
      .map((budgetClass) => ({ source, budgetClass })));
    fc.assert(fc.property(fc.constantFrom(...mismatch), ({ source, budgetClass }) => {
      expect(isM7BudgetClassAllowedForSource(source as M7BudgetSource, budgetClass)).toBe(false);
      const rejected = check([
        ...monthOpen(),
        item(budgetClass, source as M7BudgetSource, source === 'initialization' || source === 'migration' ? null : 'advance'),
      ]);
      expect(rejected.ok).toBe(false);
    }), { seed: 20261218, numRuns: 40 });
  });

  it('caps month zero at 530 initialization and an 850 event envelope', () => {
    const init = (count: number) => Array.from({ length: count }, () =>
      item('initialization', 'initialization', null));
    expect(check(init(530), 0).ok).toBe(true);
    expect(check(init(531), 0)).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    const commandEvents = 64 * 5;
    expect(check([...init(530), ...Array.from({ length: commandEvents }, (_, index) =>
      item('public_command', 'ordinary_command', `cmd_${Math.floor(index / 5)}`))], 0).ok).toBe(true);
    expect(check([...init(530), ...Array.from({ length: commandEvents + 1 }, (_, index) =>
      item('public_command', 'ordinary_command', `cmd_${Math.floor(index / 5)}`))], 0))
      .toEqual({ ok: false, code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED' });
    // Monthly M7 classes are illegal at month 0.
    expect(check([item('ruin_monthly', 'advance', 'advance')], 0))
      .toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
  });

  it('caps migration at 55 events and keeps the effective total rule', () => {
    const migration = (count: number) => Array.from({ length: count }, () =>
      item('migration', 'migration', null));
    expect(check(migration(55), 1, { migrationSourceMonthEventCount: 2_050 }).ok).toBe(true);
    expect(check(migration(56), 1, { migrationSourceMonthEventCount: 2_050 }))
      .toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(check([], 1, { migrationSourceMonthEventCount: 10 }))
      .toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(check(migration(1), 1, { unclassifiedLegacyEvents: 98 }))
      .toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
  });

  it('keeps the M6 guard behavior for the inherited 18 classes', () => {
    const base = monthOpen();
    const asM6 = (emissions: M7BudgetEmission[]) => emissions.map((emission) => ({
      ...emission,
      budgetClass: emission.budgetClass as unknown as M6BudgetEmission['budgetClass'],
    } as M6BudgetEmission));
    expect(checkM6EventBudget({
      monthIndex: 1,
      historyComplete: true,
      unclassifiedLegacyEvents: 0,
      emissions: asM6(base),
    }).ok).toBe(true);
    expect(check([...base, item('ruin_monthly', 'advance', 'advance')]).ok).toBe(true);
    expect(check([...base, item('ruin_monthly', 'advance', 'advance')]).ok)
      .toBe(checkM6EventBudget({
        monthIndex: 1,
        historyComplete: true,
        unclassifiedLegacyEvents: 0,
        emissions: asM6(base),
      }).ok);
  });

  it('memoizes no hidden state: repeated checks on the same input agree (property)', () => {
    fc.assert(fc.property(
      fc.array(fc.constantFrom(...NEW_MONTHLY_CLASSES), { minLength: 0, maxLength: 30 }),
      (classes) => {
        const emissions = [...monthOpen(), ...classes.map((budgetClass) => item(budgetClass, 'advance', 'advance'))];
        const first = check(emissions);
        const second = check(structuredClone(emissions));
        expect(second).toEqual(first);
        const overLimit = classes.some((budgetClass) => {
          const count = classes.filter((entry) => entry === budgetClass).length;
          return count > NEW_CLASS_CAPS[budgetClass];
        });
        if (overLimit) expect(first.ok).toBe(false);
      },
    ), { seed: 20261218, numRuns: 60 });
  });
});

describe('M7 currentMonthBudgetCounts (24 classes)', () => {
  it('returns all 24 classes zero-filled and counts only the named month', () => {
    const events = [
      { monthIndex: 1, budgetClass: 'ruin_monthly' as M7BudgetClass },
      { monthIndex: 1, budgetClass: 'ruin_monthly' as M7BudgetClass },
      { monthIndex: 1, budgetClass: 'public_command' as M7BudgetClass },
      { monthIndex: 0, budgetClass: 'public_command' as M7BudgetClass },
      { monthIndex: 2, budgetClass: 'breakthrough_monthly' as M7BudgetClass },
    ];
    const monthOne = currentMonthBudgetCounts(events, 1);
    expect(Object.keys(monthOne).sort()).toEqual([...M7_EVENT_BUDGET_CLASSES].sort());
    expect(Object.values(monthOne).every((value) => Number.isInteger(value))).toBe(true);
    for (const budgetClass of M7_EVENT_BUDGET_CLASSES) {
      if (budgetClass === 'ruin_monthly' || budgetClass === 'public_command') continue;
      expect(monthOne[budgetClass], budgetClass).toBe(0);
    }
    expect(monthOne.ruin_monthly).toBe(2);
    expect(monthOne.public_command).toBe(1);
    const monthZero = currentMonthBudgetCounts(events, 0);
    expect(monthZero.public_command).toBe(1);
    expect(monthZero.ruin_monthly).toBe(0);
    const empty = currentMonthBudgetCounts([], 9);
    expect(empty).toEqual(Object.fromEntries(M7_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0])));
    expect(monthOne.breakthrough_monthly).toBe(0);
  });

  it('rejects unknown budget classes and ignores nothing silently (property)', () => {
    expect(() => currentMonthBudgetCounts([
      { monthIndex: 1, budgetClass: 'mystery' as M7BudgetClass },
    ], 1)).toThrow();
    fc.assert(fc.property(
      fc.array(fc.tuple(
        fc.constantFrom(...M7_EVENT_BUDGET_CLASSES),
        fc.integer({ min: 0, max: 3 }),
      ), { minLength: 0, maxLength: 40 }),
      fc.integer({ min: 0, max: 3 }),
      (events, monthIndex) => {
        const typed = events.map(([budgetClass, month]) => ({ monthIndex: month, budgetClass }));
        const counts = currentMonthBudgetCounts(typed, monthIndex);
        const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
        const expected = typed.filter((event) => event.monthIndex === monthIndex).length;
        expect(total).toBe(expected);
        for (const budgetClass of M7_EVENT_BUDGET_CLASSES) {
          expect(counts[budgetClass]).toBe(
            typed.filter((event) => event.monthIndex === monthIndex && event.budgetClass === budgetClass).length,
          );
        }
      },
    ), { seed: 20261218, numRuns: 60 });
  });
});

describe('M7 command event caps arithmetic consistency', () => {
  it('keeps every new command cap within the ordinary 5-event cap and month public_command cap', () => {
    expect(M7Types.M7_MAX_ORDINARY_COMMAND_EVENTS).toBe(5);
    const newCaps = {
      explore_ruin: 3,
      confront_creature: 1,
      offer_pact: 1,
      break_pact: 2,
      transfer_artifact: 1,
      enter_realm: 1,
      leave_realm: 1,
    } as const;
    for (const [kind, cap] of Object.entries(newCaps)) {
      expect(M7_COMMAND_EVENT_CAPS[kind as keyof typeof newCaps], kind).toBe(cap);
      expect(cap).toBeLessThanOrEqual(M7Types.M7_MAX_ORDINARY_COMMAND_EVENTS);
      expect(cap).toBeGreaterThan(0);
    }
    // explore_ruin: ruin_explored + (artifact_recorded|ruin_opened) + realm_gate_opened = 3.
    expect(M7_COMMAND_EVENT_CAPS.explore_ruin).toBe(3);
    // break_pact: pact_breached + pact_ended = 2.
    expect(M7_COMMAND_EVENT_CAPS.break_pact).toBe(2);
    // No new command can emit more public_command events than the monthly class allows at 64 executions.
    const maxNewCommandEvents = Math.max(...Object.values(newCaps));
    expect(maxNewCommandEvents).toBeLessThanOrEqual(M7Types.M7_MAX_PUBLIC_COMMAND_EVENTS);
    expect(M7Types.M7_PUBLIC_COMMAND_CAP).toBe(
      (M7Types.M7_MAX_PUBLIC_COMMAND_EXECUTIONS - 1) * M7Types.M7_MAX_PUBLIC_COMMAND_EVENTS,
    );
    // The event-type budget table routes each command-emitted type through public_command.
    for (const type of [
      'ruin_opened', 'ruin_explored', 'artifact_recorded', 'artifact_moved', 'creature_died',
      'pact_formed', 'pact_breached', 'pact_ended', 'realm_gate_opened', 'realm_entered', 'realm_exited',
    ] as const) {
      expect(M7Types.M7_EVENT_BUDGET_CLASSES_BY_TYPE[type]).toContain('public_command');
    }
    // Monthly classes cover all 6 new classes in the checkM7EventBudget advance source.
    for (const budgetClass of NEW_MONTHLY_CLASSES) {
      expect(M7_BUDGET_SOURCE_CLASSES.advance, budgetClass).toContain(budgetClass);
    }
  });
});
