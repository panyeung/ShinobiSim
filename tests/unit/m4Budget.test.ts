import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { checkM4EventBudget, type M4BudgetEmission } from '../../src/simulation/core/m4Budget';

const item = (budgetClass: M4BudgetEmission['budgetClass'], source: M4BudgetEmission['source'], commandExecutionId: string | null, contractId: string | null = null, settlementId: string | null = null): M4BudgetEmission => ({
  budgetClass, source, commandExecutionId, contractId, settlementId,
});
const monthOpen = (): M4BudgetEmission[] => [
  item('inherited_pipeline', 'advance', 'advance'),
  ...Array.from({ length: 6 }, (_, i) => item('economy_monthly', 'advance', 'advance', null, `settlement_${i}`)),
];

describe('M4 event budget', () => {
  it('accepts a maximum encounter-month class envelope and rejects one more than a class cap', () => {
    const emissions: M4BudgetEmission[] = [
      ...Array.from({ length: 322 }, () => item('inherited_pipeline', 'advance', 'advance')),
      ...Array.from({ length: 6 }, (_, i) => item('economy_monthly', 'advance', 'advance', null, `settlement_${i}`)),
      ...Array.from({ length: 240 }, (_, i) => item('contract_monthly', 'advance', 'advance', `contract_${Math.floor(i / 5)}`)),
      ...Array.from({ length: 77 }, () => item('politics_monthly', 'advance', 'advance')),
      ...Array.from({ length: 310 }, (_, i) => item('public_command', 'ordinary_command', `cmd_${Math.floor(i / 5)}`)),
      ...Array.from({ length: 22 }, () => item('combat', 'combat_command', 'combat')),
      ...Array.from({ length: 128 }, () => item('captivity', 'advance', 'advance')),
      ...Array.from({ length: 64 }, () => item('health_monthly', 'advance', 'advance')),
    ];
    expect(checkM4EventBudget({ monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0, emissions })).toEqual({ ok: true });
    expect(emissions).toHaveLength(1169);
    expect(checkM4EventBudget({ monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0, emissions: [...emissions, item('health_monthly', 'advance', 'advance')] })).toMatchObject({ ok: false });
  });

  it('keeps the 64 execution cap, combat cascade cap, and no-encounter public cap distinct', () => {
    const ordinary = [
      ...Array.from({ length: 315 }, (_, i) => item('public_command', 'ordinary_command', `cmd_${Math.floor(i / 5)}`)),
      ...monthOpen(),
    ];
    expect(checkM4EventBudget({ monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0, emissions: ordinary })).toEqual({ ok: true });
    expect(checkM4EventBudget({ monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0, emissions: [...ordinary, item('combat', 'combat_command', 'combat')] })).toMatchObject({ ok: false });
    const cascade: M4BudgetEmission[] = [
      ...monthOpen(),
      ...Array.from({ length: 22 }, () => item('combat', 'combat_command', 'combat')),
      ...Array.from({ length: 7 }, () => item('inherited_pipeline', 'combat_command', 'combat')),
      ...Array.from({ length: 77 }, () => item('politics_monthly', 'combat_command', 'combat')),
      ...Array.from({ length: 96 }, (_, i) => item('contract_monthly', 'combat_command', 'combat', `contract_${Math.floor(i / 2)}`)),
      ...Array.from({ length: 64 }, () => item('captivity', 'combat_command', 'combat')),
    ];
    expect(checkM4EventBudget({ monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0, emissions: cascade })).toEqual({ ok: true });
    expect(checkM4EventBudget({ monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0, emissions: [...cascade, item('captivity', 'combat_command', 'combat')] })).toMatchObject({ ok: false });
  });

  it('preserves the M3 month-zero public-event envelope when appending the upgrade marker', () => {
    const monthZero = [
      ...Array.from({ length: 320 }, (_, i) => item('public_command', 'ordinary_command', `cmd_${Math.floor(i / 5)}`)),
      item('migration', 'migration', null),
    ];
    expect(checkM4EventBudget({ monthIndex: 0, historyComplete: true, unclassifiedLegacyEvents: 0, emissions: monthZero })).toEqual({ ok: true });
    expect(checkM4EventBudget({
      monthIndex: 0,
      historyComplete: true,
      unclassifiedLegacyEvents: 0,
      emissions: [...monthZero, item('public_command', 'ordinary_command', 'cmd_64')],
    })).toMatchObject({ ok: false, code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED' });
  });

  it('accepts the full M3 migration-class allowance plus the M4 marker and rejects one more', () => {
    const migrationRows = Array.from({ length: 34 }, () => item('migration', 'migration', null));
    expect(checkM4EventBudget({
      monthIndex: 1,
      historyComplete: true,
      unclassifiedLegacyEvents: 31,
      emissions: migrationRows,
    })).toEqual({ ok: true });
    expect(checkM4EventBudget({
      monthIndex: 1,
      historyComplete: true,
      unclassifiedLegacyEvents: 31,
      emissions: [...migrationRows, item('migration', 'migration', null)],
    })).toMatchObject({ ok: false });

    fc.assert(fc.property(
      fc.integer({ min: 1, max: 34 }),
      fc.integer({ min: 0, max: 97 }),
      fc.boolean(),
      (migrationCount, legacyCount, includesCompletedMonth) => {
        const emissions = [
          ...Array.from({ length: migrationCount }, () => item('migration', 'migration', null)),
          ...(includesCompletedMonth ? monthOpen() : []),
        ];
        expect(checkM4EventBudget({
          monthIndex: 1,
          historyComplete: true,
          unclassifiedLegacyEvents: legacyCount,
          emissions,
        })).toEqual({ ok: true });
      },
    ), { seed: 20261207, numRuns: 100 });
  });

  it('reserves one of 64 execution IDs for advance during a migration month', () => {
    fc.assert(fc.property(fc.integer({ min: 63, max: 64 }), (count) => {
      const emissions = [
        item('migration', 'migration', null),
        ...Array.from({ length: count }, (_, i) => item('public_command', 'ordinary_command', `cmd_${i}`)),
      ];
      expect(checkM4EventBudget({
        monthIndex: 1,
        historyComplete: true,
        unclassifiedLegacyEvents: 0,
        emissions,
      }).ok).toBe(count === 63);
    }), { seed: 20261208, numRuns: 20 });
  });

  it('accepts 64 total execution IDs and rejects a 65th', () => {
    const sixtyThreePublicCommands = Array.from({ length: 315 }, (_, i) =>
      item('public_command', 'ordinary_command', `cmd_${Math.floor(i / 5)}`));
    expect(checkM4EventBudget({
      monthIndex: 1,
      historyComplete: true,
      unclassifiedLegacyEvents: 0,
      emissions: [...sixtyThreePublicCommands, ...monthOpen()],
    })).toEqual({ ok: true });

    const sixtyFourPublicCommands = Array.from({ length: 315 }, (_, i) =>
      item('public_command', 'ordinary_command', `cmd_${i < 300 ? Math.floor(i / 5) : 60 + Math.floor((i - 300) / 4)}`));
    expect(checkM4EventBudget({
      monthIndex: 1,
      historyComplete: true,
      unclassifiedLegacyEvents: 0,
      emissions: [...sixtyFourPublicCommands, ...monthOpen()],
    })).toMatchObject({ ok: false, code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED' });
  });

  it('accepts the 310 public-event combat ceiling and rejects 311', () => {
    const combatMonth = (publicCount: number): M4BudgetEmission[] => [
      ...monthOpen(),
      ...Array.from({ length: publicCount }, (_, i) =>
        item('public_command', 'ordinary_command', `cmd_${Math.floor(i / 5)}`)),
      item('combat', 'combat_command', 'combat'),
    ];
    expect(checkM4EventBudget({
      monthIndex: 1,
      historyComplete: true,
      unclassifiedLegacyEvents: 0,
      emissions: combatMonth(310),
    })).toEqual({ ok: true });
    expect(checkM4EventBudget({
      monthIndex: 1,
      historyComplete: true,
      unclassifiedLegacyEvents: 0,
      emissions: combatMonth(311),
    })).toMatchObject({ ok: false, code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED' });
  });

  it('caps unclassified legacy events at the frozen M3 allowance and requires a migration marker', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 97 }), (count) => {
      const migrationRows = [item('migration', 'migration', null)];
      expect(checkM4EventBudget({
        monthIndex: 1,
        historyComplete: true,
        unclassifiedLegacyEvents: count,
        emissions: migrationRows,
      })).toEqual({ ok: true });
    }), { seed: 20261206, numRuns: 100 });
    expect(checkM4EventBudget({
      monthIndex: 1,
      historyComplete: true,
      unclassifiedLegacyEvents: 98,
      emissions: [item('migration', 'migration', null)],
    })).toMatchObject({ ok: false });
    expect(checkM4EventBudget({
      monthIndex: 1,
      historyComplete: true,
      unclassifiedLegacyEvents: 97,
      emissions: [],
    })).toMatchObject({ ok: false });
  });

  it('rejects M4 combat and captivity producers in month zero', () => {
    for (const emission of [
      item('combat', 'combat_command', 'combat'),
      item('captivity', 'captivity_command', 'capture'),
      item('health_monthly', 'advance', 'advance'),
    ]) {
      expect(checkM4EventBudget({
        monthIndex: 0,
        historyComplete: true,
        unclassifiedLegacyEvents: 0,
        emissions: [emission],
      })).toMatchObject({ ok: false });
    }
  });

  it('caps the month-zero M3 prefix plus the single M4 upgrade marker at 577 events', () => {
    const sourceMonth = [
      ...Array.from({ length: 256 }, () => item('initialization', 'initialization', null)),
      ...Array.from({ length: 320 }, (_, i) => item('public_command', 'ordinary_command', `cmd_${Math.floor(i / 5)}`)),
      item('migration', 'migration', null),
    ];
    expect(checkM4EventBudget({
      monthIndex: 0,
      historyComplete: true,
      unclassifiedLegacyEvents: 0,
      emissions: sourceMonth,
    })).toEqual({ ok: true });
    expect(checkM4EventBudget({
      monthIndex: 0,
      historyComplete: true,
      unclassifiedLegacyEvents: 1,
      emissions: sourceMonth,
    })).toMatchObject({ ok: false });
  });

  it('enforces the ordinary command boundary for generated event counts', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 5 }), (count) => {
      const result = checkM4EventBudget({
        monthIndex: 1,
        historyComplete: true,
        unclassifiedLegacyEvents: 0,
        emissions: [...monthOpen(), ...Array.from({ length: count }, () => item('public_command', 'ordinary_command', 'cmd'))],
      });
      expect(result).toEqual({ ok: true });
      expect(checkM4EventBudget({
        monthIndex: 1,
        historyComplete: true,
        unclassifiedLegacyEvents: 0,
        emissions: [...monthOpen(), ...Array.from({ length: 6 }, () => item('public_command', 'ordinary_command', 'cmd'))],
      })).toMatchObject({ ok: false, code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED' });
    }), { seed: 20261205, numRuns: 100 });
  });

  it('fails closed when the archive is incomplete or legacy count is malformed', () => {
    expect(checkM4EventBudget({ monthIndex: 1, historyComplete: false, unclassifiedLegacyEvents: 0, emissions: [] })).toMatchObject({ ok: false });
    expect(checkM4EventBudget({ monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: -1, emissions: [] })).toMatchObject({ ok: false });
  });
});
