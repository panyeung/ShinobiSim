import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { M6_BUDGET_SOURCE_CLASSES } from '../../src/simulation/core/m6Budget';
import { M6_MAX_ACCOUNTS } from '../../src/simulation/core/m6Types';
import * as M7Types from '../../src/simulation/core/m7Types';
import {
  M7_BUDGET_SOURCE_CLASSES,
  M7_MONTHLY_CLASS_CAPS,
  isM7BudgetClassAllowedForSource,
  type M7BudgetClass,
  type M7BudgetSource,
} from '../../src/simulation/core/m7Budget';
import { M7_COMMAND_EVENT_CAPS } from '../../src/simulation/core/m7Commands';
import * as M8Types from '../../src/simulation/core/m8Types';
import {
  M8_BUDGET_SOURCE_CLASSES,
  M8_EVENT_BUDGET_CLASSES,
  M8_MONTHLY_CLASS_CAPS,
  checkM8EventBudget,
  currentMonthBudgetCounts,
  isM8BudgetClassAllowedForSource,
  type M8BudgetClass,
  type M8BudgetEmission,
  type M8BudgetSource,
} from '../../src/simulation/core/m8Budget';
import { M8_COMMAND_EVENT_CAPS } from '../../src/simulation/core/m8Commands';

const SOURCES: readonly M8BudgetSource[] = [
  'ordinary_command', 'player_action_command', 'sandbox_command', 'combat_command',
  'captivity_command', 'advance', 'initialization', 'migration',
];

const item = (
  budgetClass: M8BudgetClass,
  source: M8BudgetSource,
  commandExecutionId: string | null,
  options: {
    contractId?: string | null;
    settlementId?: string | null;
    eventType?: string;
  } = {},
): M8BudgetEmission => ({
  budgetClass,
  source,
  commandExecutionId,
  contractId: options.contractId ?? null,
  settlementId: options.settlementId ?? null,
  ...(options.eventType === undefined ? {} : { eventType: options.eventType }),
});

const monthOpen = (settlementCount = 6): M8BudgetEmission[] => [
  item('inherited_pipeline', 'advance', 'advance_cmd'),
  ...Array.from({ length: settlementCount }, (_, index) =>
    item('economy_monthly', 'advance', 'advance_cmd', { settlementId: `settlement_${index}` })),
];

const check = (emissions: M8BudgetEmission[], monthIndex = 1, extra: {
  unclassifiedLegacyEvents?: number;
  migrationSourceMonthEventCount?: number;
} = {}) => checkM8EventBudget({
  monthIndex,
  historyComplete: true,
  unclassifiedLegacyEvents: extra.unclassifiedLegacyEvents ?? 0,
  ...(extra.migrationSourceMonthEventCount === undefined
    ? {}
    : { migrationSourceMonthEventCount: extra.migrationSourceMonthEventCount }),
  emissions,
});

describe('M8 event budget frozen arithmetic (design §9.3)', () => {
  it('recomputes the whole §9.3 table from first principles', () => {
    expect(M8Types.M8_MAX_INITIALIZATION_EVENTS).toBe(531);
    expect(M8Types.M8_MAX_INITIALIZATION_EVENTS).toBe(M7Types.M7_MAX_INITIALIZATION_EVENTS + 1);
    expect(M8Types.M8_MONTH_ZERO_ENVELOPE).toBe(851);
    expect(M8Types.M8_MONTH_ZERO_ENVELOPE).toBe(M8Types.M8_MAX_INITIALIZATION_EVENTS + 64 * 5);

    const entries = Object.entries(M8_MONTHLY_CLASS_CAPS) as Array<[M8BudgetClass, number]>;
    expect(entries).toHaveLength(24);
    expect(Object.keys(M8_MONTHLY_CLASS_CAPS).sort()).toEqual([...M8_EVENT_BUDGET_CLASSES].sort());

    const independentSum = entries
      .filter(([budgetClass]) => budgetClass !== 'initialization' && budgetClass !== 'migration')
      .reduce((sum, [, cap]) => sum + cap, 0);
    expect(independentSum).toBe(2_087);
    expect(M8Types.M8_INDEPENDENT_CLASS_CAP_SUM).toBe(independentSum);
    expect(M8Types.M8_ENCOUNTER_MONTH_ENVELOPE).toBe(independentSum - 315 + 310);
    expect(M8Types.M8_ENCOUNTER_MONTH_ENVELOPE).toBe(2_082);
    expect(M8Types.M8_NO_ENCOUNTER_MONTH_ENVELOPE).toBe(independentSum - 22);
    expect(M8Types.M8_NO_ENCOUNTER_MONTH_ENVELOPE).toBe(2_065);
    expect(M8Types.M8_MAX_EVENTS).toBe(independentSum + 32);
    expect(M8Types.M8_MAX_EVENTS).toBe(2_119);
    expect(M8Types.M8_MONTH_EVENT_CAP).toBe(M8Types.M8_MAX_EVENTS);
    expect(M8Types.M8_MAX_ADVANCE_RESULT_EVENTS).toBe(2_119 * 600);
    expect(M8Types.M8_MAX_ADVANCE_RESULT_EVENTS).toBe(1_271_400);
    expect(M8Types.M8_MAX_MIGRATION_EVENTS).toBe(55 + 1);
    expect(M8Types.M8_MAX_MIGRATION_EVENTS).toBe(56);
    expect(M8Types.M8_MAX_MIGRATION_SOURCE_MONTH_EVENTS).toBe(2_119);
    expect(M8Types.M8_LEDGER_MONTHLY_CAP).toBe(540 + 8);
    expect(M8Types.M8_LEDGER_MONTHLY_CAP).toBe(548);
    expect(M8Types.M8_LEDGER_MONTH_ZERO_CAP).toBe(256);
    expect(M8Types.M8_LEDGER_RETENTION_TAIL_CAP).toBe(548 * 2);
    expect(M8Types.M8_LEDGER_RETENTION_TAIL_CAP).toBe(1_096);
    expect(M8Types.M8_MAX_PUBLIC_COMMAND_EXECUTIONS).toBe(64);
    expect(M8Types.M8_PUBLIC_COMMAND_CAP).toBe(315);
    // Month-zero public-command cap stays 64 * 5 = 320 (M7 parity; 851 = 531 + 64 * 5).
    expect(M8Types.M8_PUBLIC_COMMAND_MONTH_ZERO_CAP).toBe(64 * 5);
    expect(M8Types.M8_PUBLIC_COMMAND_MONTH_ZERO_CAP).toBe(320);
    expect(M8Types.M8_MONTH_ZERO_ENVELOPE).toBe(
      M8Types.M8_MAX_INITIALIZATION_EVENTS + M8Types.M8_PUBLIC_COMMAND_MONTH_ZERO_CAP,
    );
    expect(M8Types.M8_PUBLIC_COMMAND_ENCOUNTER_CAP).toBe(310);
    expect(M8_MONTHLY_CLASS_CAPS.initialization).toBe(531);
    expect(M8_MONTHLY_CLASS_CAPS.migration).toBe(56);
    expect(M8_MONTHLY_CLASS_CAPS.public_command).toBe(315);
    expect(M8_COMMAND_EVENT_CAPS.select_start_character).toBe(1);
    expect(M8_COMMAND_EVENT_CAPS).toEqual({ ...M7_COMMAND_EVENT_CAPS, select_start_character: 1 });
  });

  it('matches M7 budget constants item by item except the three frozen changes (531/851/56)', () => {
    const scalarPairs: Array<[string, number, number]> = [
      ['M8_MAX_INITIALIZATION_EVENTS', M8Types.M8_MAX_INITIALIZATION_EVENTS, M7Types.M7_MAX_INITIALIZATION_EVENTS],
      ['M8_MONTH_ZERO_ENVELOPE', M8Types.M8_MONTH_ZERO_ENVELOPE, M7Types.M7_MONTH_ZERO_ENVELOPE],
      ['M8_MAX_MIGRATION_EVENTS', M8Types.M8_MAX_MIGRATION_EVENTS, M7Types.M7_MAX_MIGRATION_EVENTS],
      ['M8_MAX_MIGRATION_SOURCE_MONTH_EVENTS', M8Types.M8_MAX_MIGRATION_SOURCE_MONTH_EVENTS, M7Types.M7_MAX_EVENTS],
      ['M8_INDEPENDENT_CLASS_CAP_SUM', M8Types.M8_INDEPENDENT_CLASS_CAP_SUM, M7Types.M7_INDEPENDENT_CLASS_CAP_SUM],
      ['M8_ENCOUNTER_MONTH_ENVELOPE', M8Types.M8_ENCOUNTER_MONTH_ENVELOPE, M7Types.M7_ENCOUNTER_MONTH_ENVELOPE],
      ['M8_NO_ENCOUNTER_MONTH_ENVELOPE', M8Types.M8_NO_ENCOUNTER_MONTH_ENVELOPE, M7Types.M7_NO_ENCOUNTER_MONTH_ENVELOPE],
      ['M8_MAX_EVENTS', M8Types.M8_MAX_EVENTS, M7Types.M7_MAX_EVENTS],
      ['M8_MONTH_EVENT_CAP', M8Types.M8_MONTH_EVENT_CAP, M7Types.M7_MONTH_EVENT_CAP],
      ['M8_MAX_ADVANCE_RESULT_EVENTS', M8Types.M8_MAX_ADVANCE_RESULT_EVENTS, M7Types.M7_MAX_ADVANCE_RESULT_EVENTS],
      ['M8_LEDGER_MONTHLY_CAP', M8Types.M8_LEDGER_MONTHLY_CAP, M7Types.M7_LEDGER_MONTHLY_CAP],
      ['M8_LEDGER_MONTH_ZERO_CAP', M8Types.M8_LEDGER_MONTH_ZERO_CAP, M7Types.M7_LEDGER_MONTH_ZERO_CAP],
      ['M8_LEDGER_RETENTION_TAIL_CAP', M8Types.M8_LEDGER_RETENTION_TAIL_CAP, M7Types.M7_LEDGER_RETENTION_TAIL_CAP],
      ['M8_MAX_LEDGER_ENTRIES', M8Types.M8_MAX_LEDGER_ENTRIES, M7Types.M7_MAX_LEDGER_ENTRIES],
      ['M8_MAX_PUBLIC_COMMAND_EXECUTIONS', M8Types.M8_MAX_PUBLIC_COMMAND_EXECUTIONS, M7Types.M7_MAX_PUBLIC_COMMAND_EXECUTIONS],
      ['M8_MAX_PUBLIC_COMMAND_EVENTS', M8Types.M8_MAX_PUBLIC_COMMAND_EVENTS, M7Types.M7_MAX_PUBLIC_COMMAND_EVENTS],
      ['M8_PUBLIC_COMMAND_CAP', M8Types.M8_PUBLIC_COMMAND_CAP, M7Types.M7_PUBLIC_COMMAND_CAP],
      ['M8_PUBLIC_COMMAND_MONTH_ZERO_CAP', M8Types.M8_PUBLIC_COMMAND_MONTH_ZERO_CAP, M7Types.M7_PUBLIC_COMMAND_MONTH_ZERO_CAP],
      ['M8_PUBLIC_COMMAND_ENCOUNTER_CAP', M8Types.M8_PUBLIC_COMMAND_ENCOUNTER_CAP, M7Types.M7_PUBLIC_COMMAND_ENCOUNTER_CAP],
      ['M8_MAX_ACCOUNTS', M8Types.M8_MAX_ACCOUNTS, M6_MAX_ACCOUNTS],
    ];
    const differing: string[] = [];
    for (const [name, m8Value, m7Value] of scalarPairs) {
      if (m8Value !== m7Value) differing.push(name);
    }
    expect(differing).toEqual([
      'M8_MAX_INITIALIZATION_EVENTS',
      'M8_MONTH_ZERO_ENVELOPE',
      'M8_MAX_MIGRATION_EVENTS',
    ]);
    expect(M8Types.M8_MAX_INITIALIZATION_EVENTS - M7Types.M7_MAX_INITIALIZATION_EVENTS).toBe(1);
    expect(M8Types.M8_MONTH_ZERO_ENVELOPE - M7Types.M7_MONTH_ZERO_ENVELOPE).toBe(1);
    expect(M8Types.M8_MAX_MIGRATION_EVENTS - M7Types.M7_MAX_MIGRATION_EVENTS).toBe(1);

    expect(Object.keys(M8_MONTHLY_CLASS_CAPS).sort()).toEqual(Object.keys(M7_MONTHLY_CLASS_CAPS).sort());
    const differingCaps = Object.keys(M7_MONTHLY_CLASS_CAPS).filter((key) =>
      M8_MONTHLY_CLASS_CAPS[key as M7BudgetClass] !== M7_MONTHLY_CLASS_CAPS[key as M7BudgetClass]);
    expect(differingCaps.sort()).toEqual(['initialization', 'migration']);
    expect(M8_MONTHLY_CLASS_CAPS.initialization - M7_MONTHLY_CLASS_CAPS.initialization).toBe(1);
    expect(M8_MONTHLY_CLASS_CAPS.migration - M7_MONTHLY_CLASS_CAPS.migration).toBe(1);
  });

  it('keeps the source-class table identical to M7 and accepts the same class/source pairs', () => {
    expect(Object.keys(M8_BUDGET_SOURCE_CLASSES).sort()).toEqual([...SOURCES].sort());
    expect(Object.keys(M8_BUDGET_SOURCE_CLASSES).sort()).toEqual(Object.keys(M7_BUDGET_SOURCE_CLASSES).sort());
    for (const source of SOURCES) {
      expect(M8_BUDGET_SOURCE_CLASSES[source]).toEqual(M7_BUDGET_SOURCE_CLASSES[source]);
    }
    for (const source of SOURCES) {
      for (const budgetClass of M8_EVENT_BUDGET_CLASSES) {
        expect(isM8BudgetClassAllowedForSource(source, budgetClass))
          .toBe(isM7BudgetClassAllowedForSource(source as M7BudgetSource, budgetClass as M7BudgetClass));
      }
    }
    expect(M6_BUDGET_SOURCE_CLASSES.ordinary_command).toEqual(['public_command']);
    // historical_start_selected maps only to public_command (never initialization or an unknown class).
    expect(M8Types.M8_EVENT_BUDGET_CLASSES_BY_TYPE.historical_start_selected).toEqual(['public_command']);
    expect(M8Types.M8_EVENT_BUDGET_CLASSES_BY_TYPE.historical_start_selected).not.toContain('initialization');
    expect(M8_EVENT_BUDGET_CLASSES).toEqual(M8Types.M8_EVENT_BUDGET_CLASSES);
  });
});

describe('M8 budget guard and counter rebuild (design §9.3, I-20)', () => {
  it('accepts a valid month and the exact month-0 initialization cap (531) but rejects 532', () => {
    expect(check(monthOpen(), 1)).toEqual({ ok: true });
    expect(check(monthOpen(), 7)).toEqual({ ok: true });

    const initEvents = (count: number): M8BudgetEmission[] =>
      Array.from({ length: count }, () => item('initialization', 'initialization', null));
    expect(check(initEvents(531), 0)).toEqual({ ok: true });
    expect(check(initEvents(532), 0)).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(check([...monthOpen(), item('ruin_monthly', 'advance', 'advance_cmd')], 0).ok).toBe(false);
  });

  it('rejects unknown classes, mismatched classes/sources and historical_start_selected misclassifications', () => {
    const badClass = { ...item('public_command', 'ordinary_command', 'cmd_1'), budgetClass: 'm8_monthly' } as unknown as M8BudgetEmission;
    expect(check([...monthOpen(), badClass], 1)).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(check([...monthOpen(), item('public_command', 'advance', 'cmd_1')], 1))
      .toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(check([...monthOpen(), { ...item('public_command', 'ordinary_command', 'cmd_1'), source: 'nope' as never }], 1))
      .toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    // historical_start_selected must be public_command: initialization is rejected, unknown class too.
    const misclassified = item('initialization', 'initialization', null, { eventType: 'historical_start_selected' });
    expect(check([misclassified], 0)).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(check([...monthOpen(), item('public_command', 'ordinary_command', 'cmd_1', { eventType: 'historical_start_selected' })], 1))
      .toEqual({ ok: true });
    expect(M8Types.m8EmittedEventSchema.safeParse({
      eventFormatVersion: 8,
      id: 'evt_000010',
      monthIndex: 0,
      sequence: 10,
      participants: [{ kind: 'character', id: 'character_0001' }],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'initialization',
      commandExecutionId: null,
      type: 'historical_start_selected',
      payload: { previousCharacterId: null, nextCharacterId: 'character_0001', prehistoryMonths: 0 },
    }).success).toBe(false);
  });

  it('rebuilds the 24-class currentMonthBudgetCounts and fails closed on unknown classes', () => {
    const events = [
      ...Array.from({ length: 4 }, () => ({ monthIndex: 1, budgetClass: 'public_command' as M8BudgetClass })),
      ...Array.from({ length: 2 }, () => ({ monthIndex: 1, budgetClass: 'combat' as M8BudgetClass })),
      { monthIndex: 2, budgetClass: 'initialization' as M8BudgetClass },
    ];
    const counts = currentMonthBudgetCounts(events, 1);
    expect(Object.keys(counts)).toHaveLength(24);
    expect(Object.values(counts).reduce((sum, value) => sum + value, 0)).toBe(6);
    expect(counts.public_command).toBe(4);
    expect(counts.combat).toBe(2);
    expect(counts.initialization).toBe(0);
    expect(() => currentMonthBudgetCounts([{ monthIndex: 1, budgetClass: 'm8_monthly' as M8BudgetClass }], 1))
      .toThrow(/Unknown M8 budget class/u);
    expect(currentMonthBudgetCounts([], 0)).toEqual(Object.fromEntries(M8_EVENT_BUDGET_CLASSES.map((name) => [name, 0])));
  });

  it('checks the public-command execution cap and per-command event cap over generated counts (property)', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 320 }),
      fc.integer({ min: 1, max: 24 }),
      (eventCount, monthIndex) => {
        // 63 non-advance executions at 5 events each = 315 public-command events is the exact ceiling.
        const executions = Math.ceil(eventCount / 5);
        const emissions: M8BudgetEmission[] = [...monthOpen()];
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

  it('recomputes month counts for arbitrary retained event lists (property)', () => {
    fc.assert(fc.property(
      fc.array(fc.record({
        monthIndex: fc.integer({ min: 0, max: 8 }),
        budgetClass: fc.constantFrom(...M8_EVENT_BUDGET_CLASSES),
      }), { maxLength: 80 }),
      fc.integer({ min: 0, max: 8 }),
      (events, monthIndex) => {
        const counts = currentMonthBudgetCounts(events, monthIndex);
        expect(Object.keys(counts)).toHaveLength(24);
        const inMonth = events.filter((event) => event.monthIndex === monthIndex);
        expect(Object.values(counts).reduce((sum, value) => sum + value, 0)).toBe(inMonth.length);
        for (const budgetClass of M8_EVENT_BUDGET_CLASSES) {
          expect(counts[budgetClass]).toBe(inMonth.filter((event) => event.budgetClass === budgetClass).length);
        }
      },
    ), { numRuns: 80 });
  });
});
