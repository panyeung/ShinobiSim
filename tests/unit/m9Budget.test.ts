import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  M7_BUDGET_SOURCE_CLASSES,
  M7_MONTHLY_CLASS_CAPS,
} from '../../src/simulation/core/m7Budget';
import * as M8Types from '../../src/simulation/core/m8Types';
import {
  M8_BUDGET_SOURCE_CLASSES,
  M8_MONTHLY_CLASS_CAPS,
  isM8BudgetClassAllowedForSource,
  type M8BudgetClass,
  type M8BudgetSource,
} from '../../src/simulation/core/m8Budget';
import { M8_COMMAND_EVENT_CAPS } from '../../src/simulation/core/m8Commands';
import * as M9Types from '../../src/simulation/core/m9Types';
import {
  M9_BUDGET_SOURCE_CLASSES,
  M9_EVENT_BUDGET_CLASSES,
  M9_MONTHLY_CLASS_CAPS,
  checkM9EventBudget,
  currentMonthBudgetCounts,
  isM9BudgetClassAllowedForSource,
  type M9BudgetClass,
  type M9BudgetEmission,
  type M9BudgetSource,
} from '../../src/simulation/core/m9Budget';
import { M9_COMMAND_EVENT_CAPS } from '../../src/simulation/core/m9Commands';

const SOURCES: readonly M9BudgetSource[] = [
  'ordinary_command', 'player_action_command', 'sandbox_command', 'combat_command',
  'captivity_command', 'advance', 'initialization', 'migration',
];

const item = (
  budgetClass: M9BudgetClass,
  source: M9BudgetSource,
  commandExecutionId: string | null,
  options: {
    contractId?: string | null;
    settlementId?: string | null;
    eventType?: string;
  } = {},
): M9BudgetEmission => ({
  budgetClass,
  source,
  commandExecutionId,
  contractId: options.contractId ?? null,
  settlementId: options.settlementId ?? null,
  ...(options.eventType === undefined ? {} : { eventType: options.eventType }),
});

const monthOpen = (settlementCount = 6): M9BudgetEmission[] => [
  item('inherited_pipeline', 'advance', 'advance_cmd'),
  ...Array.from({ length: settlementCount }, (_, index) =>
    item('economy_monthly', 'advance', 'advance_cmd', { settlementId: `settlement_${index}` })),
];

const check = (emissions: M9BudgetEmission[], monthIndex = 1, extra: {
  unclassifiedLegacyEvents?: number;
  migrationSourceMonthEventCount?: number;
} = {}) => checkM9EventBudget({
  monthIndex,
  historyComplete: true,
  unclassifiedLegacyEvents: extra.unclassifiedLegacyEvents ?? 0,
  ...(extra.migrationSourceMonthEventCount === undefined
    ? {}
    : { migrationSourceMonthEventCount: extra.migrationSourceMonthEventCount }),
  emissions,
});

describe('M9 event budget frozen arithmetic (design §8.3, I-33)', () => {
  it('recomputes the whole §8.3 table from first principles', () => {
    expect(M9Types.M9_MAX_INITIALIZATION_EVENTS).toBe(532);
    expect(M9Types.M9_MAX_INITIALIZATION_EVENTS).toBe(M8Types.M8_MAX_INITIALIZATION_EVENTS + 1);
    expect(M9Types.M9_MONTH_ZERO_ENVELOPE).toBe(852);
    expect(M9Types.M9_MONTH_ZERO_ENVELOPE).toBe(M9Types.M9_MAX_INITIALIZATION_EVENTS + 64 * 5);

    const entries = Object.entries(M9_MONTHLY_CLASS_CAPS) as Array<[M9BudgetClass, number]>;
    expect(entries).toHaveLength(25);
    expect(Object.keys(M9_MONTHLY_CLASS_CAPS).sort()).toEqual([...M9_EVENT_BUDGET_CLASSES].sort());

    const independentSum = entries
      .filter(([budgetClass]) => budgetClass !== 'initialization' && budgetClass !== 'migration')
      .reduce((sum, [, cap]) => sum + cap, 0);
    expect(independentSum).toBe(2_119);
    expect(independentSum).toBe(M8Types.M8_INDEPENDENT_CLASS_CAP_SUM + 32);
    expect(M9Types.M9_INDEPENDENT_CLASS_CAP_SUM).toBe(independentSum);
    expect(M9Types.M9_ENCOUNTER_MONTH_ENVELOPE).toBe(independentSum - 315 + 310);
    expect(M9Types.M9_ENCOUNTER_MONTH_ENVELOPE).toBe(2_114);
    expect(M9Types.M9_ENCOUNTER_MONTH_ENVELOPE).toBe(M8Types.M8_ENCOUNTER_MONTH_ENVELOPE + 32);
    expect(M9Types.M9_NO_ENCOUNTER_MONTH_ENVELOPE).toBe(independentSum - 22);
    expect(M9Types.M9_NO_ENCOUNTER_MONTH_ENVELOPE).toBe(2_097);
    expect(M9Types.M9_NO_ENCOUNTER_MONTH_ENVELOPE).toBe(M8Types.M8_NO_ENCOUNTER_MONTH_ENVELOPE + 32);
    expect(M9Types.M9_MAX_EVENTS).toBe(independentSum + 32);
    expect(M9Types.M9_MAX_EVENTS).toBe(2_151);
    expect(M9Types.M9_MONTH_EVENT_CAP).toBe(M9Types.M9_MAX_EVENTS);
    expect(M9Types.M9_MAX_ADVANCE_RESULT_EVENTS).toBe(2_151 * 600);
    expect(M9Types.M9_MAX_ADVANCE_RESULT_EVENTS).toBe(1_290_600);
    expect(M9Types.M9_MAX_MIGRATION_EVENTS).toBe(56 + 1);
    expect(M9Types.M9_MAX_MIGRATION_EVENTS).toBe(57);
    expect(M9Types.M9_MAX_MIGRATION_SOURCE_MONTH_EVENTS).toBe(2_119);
    expect(M9Types.M9_MAX_MIGRATION_SOURCE_MONTH_EVENTS).toBe(M8Types.M8_MAX_EVENTS);
    expect(M9Types.M9_LEDGER_MONTHLY_CAP).toBe(540 + 8);
    expect(M9Types.M9_LEDGER_MONTHLY_CAP).toBe(548);
    expect(M9Types.M9_LEDGER_MONTH_ZERO_CAP).toBe(256);
    expect(M9Types.M9_LEDGER_RETENTION_TAIL_CAP).toBe(548 * 2);
    expect(M9Types.M9_LEDGER_RETENTION_TAIL_CAP).toBe(1_096);
    expect(M9Types.M9_MAX_PUBLIC_COMMAND_EXECUTIONS).toBe(64);
    expect(M9Types.M9_PUBLIC_COMMAND_CAP).toBe(315);
    // Month-zero public-command cap stays 64 * 5 = 320 (M8 parity; 852 = 532 + 64 * 5).
    expect(M9Types.M9_PUBLIC_COMMAND_MONTH_ZERO_CAP).toBe(64 * 5);
    expect(M9Types.M9_PUBLIC_COMMAND_MONTH_ZERO_CAP).toBe(320);
    expect(M9Types.M9_MONTH_ZERO_ENVELOPE).toBe(
      M9Types.M9_MAX_INITIALIZATION_EVENTS + M9Types.M9_PUBLIC_COMMAND_MONTH_ZERO_CAP,
    );
    expect(M9Types.M9_PUBLIC_COMMAND_ENCOUNTER_CAP).toBe(310);
    expect(M9Types.M9_MAX_PUBLIC_COMMAND_EVENTS).toBe(5);
    expect(M9_MONTHLY_CLASS_CAPS.initialization).toBe(532);
    expect(M9_MONTHLY_CLASS_CAPS.migration).toBe(57);
    expect(M9_MONTHLY_CLASS_CAPS.public_command).toBe(315);
    expect(M9_MONTHLY_CLASS_CAPS.rule_monthly).toBe(32);
    expect(M9_MONTHLY_CLASS_CAPS.rule_monthly).toBe(M9Types.M9_RULE_MONTHLY_CAP);
    expect(M9_COMMAND_EVENT_CAPS).toEqual({
      ...M8_COMMAND_EVENT_CAPS,
      advance: M9Types.M9_MAX_ADVANCE_RESULT_EVENTS,
    });
    expect(M9_COMMAND_EVENT_CAPS.advance).toBe(1_290_600);
    expect(M8_COMMAND_EVENT_CAPS.advance).toBe(1_271_400);
  });

  it('matches M8 budget constants item by item except the documented 532/852/57 and +32 rule classes', () => {
    const scalarPairs: Array<[string, number, number]> = [
      ['M9_MAX_INITIALIZATION_EVENTS', M9Types.M9_MAX_INITIALIZATION_EVENTS, M8Types.M8_MAX_INITIALIZATION_EVENTS],
      ['M9_MONTH_ZERO_ENVELOPE', M9Types.M9_MONTH_ZERO_ENVELOPE, M8Types.M8_MONTH_ZERO_ENVELOPE],
      ['M9_MAX_MIGRATION_EVENTS', M9Types.M9_MAX_MIGRATION_EVENTS, M8Types.M8_MAX_MIGRATION_EVENTS],
      ['M9_MAX_MIGRATION_SOURCE_MONTH_EVENTS', M9Types.M9_MAX_MIGRATION_SOURCE_MONTH_EVENTS, M8Types.M8_MAX_EVENTS],
      ['M9_INDEPENDENT_CLASS_CAP_SUM', M9Types.M9_INDEPENDENT_CLASS_CAP_SUM, M8Types.M8_INDEPENDENT_CLASS_CAP_SUM],
      ['M9_ENCOUNTER_MONTH_ENVELOPE', M9Types.M9_ENCOUNTER_MONTH_ENVELOPE, M8Types.M8_ENCOUNTER_MONTH_ENVELOPE],
      ['M9_NO_ENCOUNTER_MONTH_ENVELOPE', M9Types.M9_NO_ENCOUNTER_MONTH_ENVELOPE, M8Types.M8_NO_ENCOUNTER_MONTH_ENVELOPE],
      ['M9_MAX_EVENTS', M9Types.M9_MAX_EVENTS, M8Types.M8_MAX_EVENTS],
      ['M9_MONTH_EVENT_CAP', M9Types.M9_MONTH_EVENT_CAP, M8Types.M8_MONTH_EVENT_CAP],
      ['M9_MAX_ADVANCE_RESULT_EVENTS', M9Types.M9_MAX_ADVANCE_RESULT_EVENTS, M8Types.M8_MAX_ADVANCE_RESULT_EVENTS],
      ['M9_LEDGER_MONTHLY_CAP', M9Types.M9_LEDGER_MONTHLY_CAP, M8Types.M8_LEDGER_MONTHLY_CAP],
      ['M9_LEDGER_MONTH_ZERO_CAP', M9Types.M9_LEDGER_MONTH_ZERO_CAP, M8Types.M8_LEDGER_MONTH_ZERO_CAP],
      ['M9_LEDGER_RETENTION_TAIL_CAP', M9Types.M9_LEDGER_RETENTION_TAIL_CAP, M8Types.M8_LEDGER_RETENTION_TAIL_CAP],
      ['M9_MAX_LEDGER_ENTRIES', M9Types.M9_MAX_LEDGER_ENTRIES, M8Types.M8_MAX_LEDGER_ENTRIES],
      ['M9_MAX_PUBLIC_COMMAND_EXECUTIONS', M9Types.M9_MAX_PUBLIC_COMMAND_EXECUTIONS, M8Types.M8_MAX_PUBLIC_COMMAND_EXECUTIONS],
      ['M9_MAX_PUBLIC_COMMAND_EVENTS', M9Types.M9_MAX_PUBLIC_COMMAND_EVENTS, M8Types.M8_MAX_PUBLIC_COMMAND_EVENTS],
      ['M9_PUBLIC_COMMAND_CAP', M9Types.M9_PUBLIC_COMMAND_CAP, M8Types.M8_PUBLIC_COMMAND_CAP],
      ['M9_PUBLIC_COMMAND_MONTH_ZERO_CAP', M9Types.M9_PUBLIC_COMMAND_MONTH_ZERO_CAP, M8Types.M8_PUBLIC_COMMAND_MONTH_ZERO_CAP],
      ['M9_PUBLIC_COMMAND_ENCOUNTER_CAP', M9Types.M9_PUBLIC_COMMAND_ENCOUNTER_CAP, M8Types.M8_PUBLIC_COMMAND_ENCOUNTER_CAP],
      ['M9_MAX_ACCOUNTS', M9Types.M9_MAX_ACCOUNTS, M8Types.M8_MAX_ACCOUNTS],
    ];
    const differing: string[] = [];
    for (const [name, m9Value, m8Value] of scalarPairs) {
      if (m9Value !== m8Value) differing.push(name);
    }
    expect(differing).toEqual([
      'M9_MAX_INITIALIZATION_EVENTS',
      'M9_MONTH_ZERO_ENVELOPE',
      'M9_MAX_MIGRATION_EVENTS',
      'M9_INDEPENDENT_CLASS_CAP_SUM',
      'M9_ENCOUNTER_MONTH_ENVELOPE',
      'M9_NO_ENCOUNTER_MONTH_ENVELOPE',
      'M9_MAX_EVENTS',
      'M9_MONTH_EVENT_CAP',
      'M9_MAX_ADVANCE_RESULT_EVENTS',
    ]);
    expect(M9Types.M9_MAX_INITIALIZATION_EVENTS - M8Types.M8_MAX_INITIALIZATION_EVENTS).toBe(1);
    expect(M9Types.M9_MONTH_ZERO_ENVELOPE - M8Types.M8_MONTH_ZERO_ENVELOPE).toBe(1);
    expect(M9Types.M9_MAX_MIGRATION_EVENTS - M8Types.M8_MAX_MIGRATION_EVENTS).toBe(1);
    for (const name of [
      'M9_INDEPENDENT_CLASS_CAP_SUM', 'M9_ENCOUNTER_MONTH_ENVELOPE', 'M9_NO_ENCOUNTER_MONTH_ENVELOPE',
      'M9_MAX_EVENTS', 'M9_MONTH_EVENT_CAP',
    ]) {
      const pair = scalarPairs.find(([key]) => key === name)!;
      expect(pair[1] - pair[2], name).toBe(32);
    }
    expect(M9Types.M9_MAX_ADVANCE_RESULT_EVENTS - M8Types.M8_MAX_ADVANCE_RESULT_EVENTS).toBe(32 * 600);
    for (const name of [
      'M9_LEDGER_MONTHLY_CAP', 'M9_LEDGER_MONTH_ZERO_CAP', 'M9_LEDGER_RETENTION_TAIL_CAP',
      'M9_MAX_LEDGER_ENTRIES', 'M9_MAX_PUBLIC_COMMAND_EXECUTIONS', 'M9_MAX_PUBLIC_COMMAND_EVENTS',
      'M9_PUBLIC_COMMAND_CAP', 'M9_PUBLIC_COMMAND_MONTH_ZERO_CAP', 'M9_PUBLIC_COMMAND_ENCOUNTER_CAP',
      'M9_MAX_MIGRATION_SOURCE_MONTH_EVENTS', 'M9_MAX_ACCOUNTS',
    ]) {
      const pair = scalarPairs.find(([key]) => key === name)!;
      expect(pair[1], name).toBe(pair[2]);
    }

    const m8Caps = M8_MONTHLY_CLASS_CAPS as Readonly<Record<string, number>>;
    const m9Caps = M9_MONTHLY_CLASS_CAPS as Readonly<Record<string, number>>;
    expect(Object.keys(M9_MONTHLY_CLASS_CAPS)).toHaveLength(Object.keys(M8_MONTHLY_CLASS_CAPS).length + 1);
    for (const key of Object.keys(M8_MONTHLY_CLASS_CAPS)) {
      if (key === 'initialization' || key === 'migration') continue;
      expect(m9Caps[key], key).toBe(m8Caps[key]);
    }
    expect(M9_MONTHLY_CLASS_CAPS.initialization - M8_MONTHLY_CLASS_CAPS.initialization).toBe(1);
    expect(M9_MONTHLY_CLASS_CAPS.migration - M8_MONTHLY_CLASS_CAPS.migration).toBe(1);
    expect(Object.keys(M9_MONTHLY_CLASS_CAPS).filter((key) => !Object.hasOwn(M8_MONTHLY_CLASS_CAPS, key)))
      .toEqual(['rule_monthly']);
    expect(M9_MONTHLY_CLASS_CAPS.rule_monthly).toBe(32);
  });

  it('matches M8 sources except advance gains rule_monthly', () => {
    expect(Object.keys(M9_BUDGET_SOURCE_CLASSES).sort()).toEqual([...SOURCES].sort());
    expect(Object.keys(M9_BUDGET_SOURCE_CLASSES).sort()).toEqual(Object.keys(M8_BUDGET_SOURCE_CLASSES).sort());
    for (const source of SOURCES) {
      if (source === 'advance') continue;
      expect(M9_BUDGET_SOURCE_CLASSES[source], source).toEqual(M8_BUDGET_SOURCE_CLASSES[source]);
    }
    expect(M9_BUDGET_SOURCE_CLASSES.advance).toEqual([...M8_BUDGET_SOURCE_CLASSES.advance, 'rule_monthly']);
    for (const source of SOURCES) {
      for (const budgetClass of M8Types.M8_EVENT_BUDGET_CLASSES) {
        expect(isM9BudgetClassAllowedForSource(source, budgetClass), `${source}/${budgetClass}`)
          .toBe(isM8BudgetClassAllowedForSource(source as M8BudgetSource, budgetClass as M8BudgetClass));
      }
    }
    for (const source of SOURCES) {
      expect(isM9BudgetClassAllowedForSource(source, 'rule_monthly'), source).toBe(source === 'advance');
    }
    expect(M9_EVENT_BUDGET_CLASSES).toEqual(M9Types.M9_EVENT_BUDGET_CLASSES);
    expect(M9_EVENT_BUDGET_CLASSES).toBe(M9Types.M9_EVENT_BUDGET_CLASSES);
    expect(M9Types.M9_EVENT_BUDGET_CLASSES_BY_TYPE.rule_fired).toEqual(['rule_monthly']);
    expect(M7_BUDGET_SOURCE_CLASSES.ordinary_command).toEqual(['public_command']);
    expect((M7_MONTHLY_CLASS_CAPS as Readonly<Record<string, number>>).rule_monthly).toBeUndefined();
  });
});

describe('M9 budget guard and counter rebuild (design §8.3, I-33)', () => {
  it('accepts a valid month and the exact month-0 initialization cap (532) but rejects 533', () => {
    expect(check(monthOpen(), 1)).toEqual({ ok: true });
    expect(check(monthOpen(), 7)).toEqual({ ok: true });

    const initEvents = (count: number): M9BudgetEmission[] =>
      Array.from({ length: count }, () => item('initialization', 'initialization', null));
    expect(check(initEvents(532), 0)).toEqual({ ok: true });
    expect(check(initEvents(533), 0)).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    const fullMonthZero: M9BudgetEmission[] = [...initEvents(532)];
    for (let execution = 0; execution < 64; execution += 1) {
      for (let index = 0; index < 5; index += 1) {
        fullMonthZero.push(item('public_command', 'ordinary_command', `cmd_${execution}`));
      }
    }
    expect(fullMonthZero).toHaveLength(852);
    expect(check(fullMonthZero, 0)).toEqual({ ok: true });
    expect(check([...fullMonthZero, item('public_command', 'ordinary_command', 'cmd_extra')], 0))
      .toEqual({ ok: false, code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED' });
    expect(check([...monthOpen(), item('rule_monthly', 'advance', 'advance_cmd')], 0).ok).toBe(false);
  });

  it('rejects unknown classes, mismatched classes/sources and rule_fired misclassifications', () => {
    const badClass = { ...item('public_command', 'ordinary_command', 'cmd_1'), budgetClass: 'm9_monthly' } as unknown as M9BudgetEmission;
    expect(check([...monthOpen(), badClass], 1)).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(check([...monthOpen(), item('public_command', 'advance', 'cmd_1')], 1))
      .toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(check([...monthOpen(), { ...item('public_command', 'ordinary_command', 'cmd_1'), source: 'nope' as never }], 1))
      .toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });

    // rule_fired must be rule_monthly from the advance source; a non-advance source or wrong class is rejected.
    expect(check([...monthOpen(), item('rule_monthly', 'advance', 'advance_cmd', { eventType: 'rule_fired' })], 1))
      .toEqual({ ok: true });
    expect(check([...monthOpen(), item('rule_monthly', 'ordinary_command', 'cmd_1', { eventType: 'rule_fired' })], 1))
      .toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(check([...monthOpen(), item('public_command', 'advance', 'advance_cmd', { eventType: 'rule_fired' })], 1))
      .toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(check([item('rule_monthly', 'advance', 'advance_cmd', { eventType: 'rule_fired' })], 1))
      .toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(check([{ ...item('rule_monthly', 'advance', 'advance_cmd', { eventType: 'rule_fired' }), contractId: 'c1' }], 1))
      .toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
  });

  it('accepts at most 32 rule_fired events per month and rejects the 33rd', () => {
    const withFires = (count: number): M9BudgetEmission[] => [
      ...monthOpen(),
      ...Array.from({ length: count }, () => item('rule_monthly', 'advance', 'advance_cmd', { eventType: 'rule_fired' })),
    ];
    expect(check(withFires(32), 1)).toEqual({ ok: true });
    expect(check(withFires(33), 1)).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(M9Types.M9_RULE_MONTHLY_CAP).toBe(32);
  });

  it('rebuilds the 25-class currentMonthBudgetCounts and fails closed on unknown classes', () => {
    const events = [
      ...Array.from({ length: 4 }, () => ({ monthIndex: 1, budgetClass: 'public_command' as M9BudgetClass })),
      ...Array.from({ length: 2 }, () => ({ monthIndex: 1, budgetClass: 'combat' as M9BudgetClass })),
      ...Array.from({ length: 3 }, () => ({ monthIndex: 1, budgetClass: 'rule_monthly' as M9BudgetClass })),
      { monthIndex: 2, budgetClass: 'initialization' as M9BudgetClass },
    ];
    const counts = currentMonthBudgetCounts(events, 1);
    expect(Object.keys(counts)).toHaveLength(25);
    expect(Object.values(counts).reduce((sum, value) => sum + value, 0)).toBe(9);
    expect(counts.public_command).toBe(4);
    expect(counts.combat).toBe(2);
    expect(counts.rule_monthly).toBe(3);
    expect(counts.initialization).toBe(0);
    expect(() => currentMonthBudgetCounts([{ monthIndex: 1, budgetClass: 'm9_monthly' as M9BudgetClass }], 1))
      .toThrow(/Unknown M9 budget class/u);
    expect(currentMonthBudgetCounts([], 0)).toEqual(
      Object.fromEntries(M9_EVENT_BUDGET_CLASSES.map((name) => [name, 0])),
    );
  });

  it('checks the public-command execution cap and per-command event cap over generated counts (property)', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 320 }),
      fc.integer({ min: 1, max: 24 }),
      (eventCount, monthIndex) => {
        const executions = Math.ceil(eventCount / 5);
        const emissions: M9BudgetEmission[] = [...monthOpen()];
        let remaining = eventCount;
        for (let execution = 0; execution < executions; execution += 1) {
          const events = Math.min(5, remaining);
          remaining -= events;
          for (let index = 0; index < events; index += 1) {
            emissions.push(item('public_command', 'ordinary_command', `cmd_${execution}`));
          }
        }
        const result = check(emissions, monthIndex);
        expect(result.ok).toBe(eventCount <= 315);
        if (!result.ok) expect(result.code).toBe('PUBLIC_COMMAND_BUDGET_EXCEEDED');
      },
    ), { numRuns: 60 });
  });

  it('accepts generated rule_fired counts iff within the 32-per-month cap (property)', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 40 }),
      fc.integer({ min: 1, max: 12 }),
      (count, monthIndex) => {
        const emissions: M9BudgetEmission[] = [
          ...monthOpen(),
          ...Array.from({ length: count }, () =>
            item('rule_monthly', 'advance', 'advance_cmd', { eventType: 'rule_fired' })),
        ];
        const result = check(emissions, monthIndex);
        expect(result.ok).toBe(count <= 32);
        if (!result.ok) expect(result.code).toBe('MONTH_EVENT_BUDGET_EXCEEDED');
      },
    ), { numRuns: 60 });
  });

  it('recomputes month counts for arbitrary retained event lists (property)', () => {
    fc.assert(fc.property(
      fc.array(fc.record({
        monthIndex: fc.integer({ min: 0, max: 8 }),
        budgetClass: fc.constantFrom(...M9_EVENT_BUDGET_CLASSES),
      }), { maxLength: 80 }),
      fc.integer({ min: 0, max: 8 }),
      (events, monthIndex) => {
        const counts = currentMonthBudgetCounts(events, monthIndex);
        expect(Object.keys(counts)).toHaveLength(25);
        const inMonth = events.filter((event) => event.monthIndex === monthIndex);
        expect(Object.values(counts).reduce((sum, value) => sum + value, 0)).toBe(inMonth.length);
        for (const budgetClass of M9_EVENT_BUDGET_CLASSES) {
          expect(counts[budgetClass]).toBe(inMonth.filter((event) => event.budgetClass === budgetClass).length);
        }
      },
    ), { numRuns: 80 });
  });
});
