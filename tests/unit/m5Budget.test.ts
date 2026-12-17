import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  checkM5EventBudget,
  M5_CAPTIVITY_CAP,
  M5_CLAN_LEADERSHIP_CAP,
  M5_COMBAT_CAP,
  M5_CONTRACT_MONTHLY_CAP,
  M5_ECONOMY_MONTHLY_CAP,
  M5_ENCOUNTER_MONTH_ENVELOPE,
  M5_HEALTH_MONTHLY_CAP,
  M5_INDEPENDENT_CLASS_CAP_SUM,
  M5_INHERITED_PIPELINE_CAP,
  M5_MAX_ACTIVE_CONTRACTS,
  M5_MAX_COMBAT_COMMAND_EVENTS,
  M5_MAX_INITIALIZATION_EVENTS,
  M5_MAX_MIGRATION_EVENTS,
  M5_MAX_MIGRATION_SOURCE_MONTH_EVENTS,
  M5_MAX_ORDINARY_COMMAND_EVENTS,
  M5_MAX_PUBLIC_COMMAND_EXECUTIONS,
  M5_MAX_UNCLASSIFIED_LEGACY_EVENTS,
  M5_MONTH_EVENT_CAP,
  M5_MONTH_ZERO_ENVELOPE,
  M5_NO_ENCOUNTER_MONTH_ENVELOPE,
  M5_PLAYER_ACTION_CAP,
  M5_POLITICS_MONTHLY_CAP,
  M5_PUBLIC_COMMAND_CAP,
  M5_PUBLIC_COMMAND_ENCOUNTER_CAP,
  M5_PUBLIC_COMMAND_MONTH_ZERO_CAP,
  M5_SANDBOX_CAP,
  type M5BudgetEmission,
} from '../../src/simulation/core/m5Budget';
import { M5_MAX_MONTHLY_CONTRACT_EVENTS } from '../../src/simulation/core/m5Types';

const item = (
  budgetClass: M5BudgetEmission['budgetClass'],
  source: M5BudgetEmission['source'],
  commandExecutionId: string | null,
  contractId: string | null = null,
  settlementId: string | null = null,
): M5BudgetEmission => ({ budgetClass, source, commandExecutionId, contractId, settlementId });

const monthOpen = (): M5BudgetEmission[] => [
  item('inherited_pipeline', 'advance', 'advance'),
  ...Array.from({ length: 6 }, (_, index) =>
    item('economy_monthly', 'advance', 'advance', null, `settlement_${index}`)),
];

describe('M5 event budget constants', () => {
  it('freezes the D32 recomputed arithmetic', () => {
    expect(M5_INHERITED_PIPELINE_CAP).toBe(642);
    expect(M5_MAX_INITIALIZATION_EVENTS).toBe(512);
    expect(M5_MONTH_ZERO_ENVELOPE).toBe(832);
    expect(M5_ECONOMY_MONTHLY_CAP).toBe(6);
    expect(M5_CONTRACT_MONTHLY_CAP).toBe(240);
    expect(M5_POLITICS_MONTHLY_CAP).toBe(77);
    expect(M5_PUBLIC_COMMAND_CAP).toBe(315);
    expect(M5_PUBLIC_COMMAND_ENCOUNTER_CAP).toBe(310);
    expect(M5_PUBLIC_COMMAND_MONTH_ZERO_CAP).toBe(320);
    expect(M5_COMBAT_CAP).toBe(22);
    expect(M5_CAPTIVITY_CAP).toBe(256);
    expect(M5_HEALTH_MONTHLY_CAP).toBe(128);
    expect(M5_CLAN_LEADERSHIP_CAP).toBe(4);
    expect(M5_SANDBOX_CAP).toBe(64);
    expect(M5_PLAYER_ACTION_CAP).toBe(64);
    expect(M5_INDEPENDENT_CLASS_CAP_SUM).toBe(1818);
    expect(M5_ENCOUNTER_MONTH_ENVELOPE).toBe(1813);
    expect(M5_NO_ENCOUNTER_MONTH_ENVELOPE).toBe(1796);
    expect(M5_MONTH_EVENT_CAP).toBe(1850);
    expect(M5_MONTH_EVENT_CAP).toBeGreaterThan(M5_INDEPENDENT_CLASS_CAP_SUM);
  });
});

describe('M5 monthly class caps', () => {
  it('accepts exact class caps and rejects one over for every class', () => {
    const check = (emissions: M5BudgetEmission[], monthIndex = 1) =>
      checkM5EventBudget({ monthIndex, historyComplete: true, unclassifiedLegacyEvents: 0, emissions });

    expect(check([...monthOpen(), ...Array.from({ length: 641 }, () => item('inherited_pipeline', 'advance', 'advance'))])).toEqual({ ok: true });
    expect(check([...monthOpen(), ...Array.from({ length: 642 }, () => item('inherited_pipeline', 'advance', 'advance'))])).toMatchObject({ ok: false });

    expect(check([...monthOpen(), item('economy_monthly', 'advance', 'advance', null, 'settlement_6')])).toMatchObject({ ok: false });

    const contracts = Array.from({ length: 240 }, (_, index) =>
      item('contract_monthly', 'advance', 'advance', `contract_${Math.floor(index / 5)}`));
    expect(check([...monthOpen(), ...contracts])).toEqual({ ok: true });
    expect(check([...monthOpen(), ...contracts, item('contract_monthly', 'advance', 'advance', 'contract_48')])).toMatchObject({ ok: false });

    expect(check([...monthOpen(), ...Array.from({ length: 77 }, () => item('politics_monthly', 'advance', 'advance'))])).toEqual({ ok: true });
    expect(check([...monthOpen(), ...Array.from({ length: 78 }, () => item('politics_monthly', 'advance', 'advance'))])).toMatchObject({ ok: false });

    expect(check([...monthOpen(), ...Array.from({ length: 256 }, () => item('captivity', 'advance', 'advance'))])).toEqual({ ok: true });
    expect(check([...monthOpen(), ...Array.from({ length: 257 }, () => item('captivity', 'advance', 'advance'))])).toMatchObject({ ok: false });

    expect(check([...monthOpen(), ...Array.from({ length: 128 }, () => item('health_monthly', 'advance', 'advance'))])).toEqual({ ok: true });
    expect(check([...monthOpen(), ...Array.from({ length: 129 }, () => item('health_monthly', 'advance', 'advance'))])).toMatchObject({ ok: false });

    expect(check([...monthOpen(), ...Array.from({ length: 4 }, () => item('clan_leadership', 'advance', 'advance'))])).toEqual({ ok: true });
    expect(check([...monthOpen(), ...Array.from({ length: 5 }, () => item('clan_leadership', 'advance', 'advance'))])).toMatchObject({ ok: false });
  });

  it('caps public_command at 315 ordinary / 310 encounter / 320 month-zero events', () => {
    const publicEvents = (count: number, perCommand = 5, prefix = 'cmd') => Array.from({ length: count }, (_, index) =>
      item('public_command', 'ordinary_command', `${prefix}_${Math.floor(index / perCommand)}`));

    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [...monthOpen(), ...publicEvents(315)],
    })).toEqual({ ok: true });
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [...monthOpen(), ...publicEvents(316)],
    })).toMatchObject({ ok: false, code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED' });

    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [...monthOpen(), ...publicEvents(310), item('combat', 'combat_command', 'combat')],
    })).toEqual({ ok: true });
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [...monthOpen(), ...publicEvents(311), item('combat', 'combat_command', 'combat')],
    })).toMatchObject({ ok: false, code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED' });

    expect(checkM5EventBudget({
      monthIndex: 0, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: publicEvents(320, 5, 'cmd0'),
    })).toEqual({ ok: true });
    expect(checkM5EventBudget({
      monthIndex: 0, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: publicEvents(321, 5, 'cmd0'),
    })).toMatchObject({ ok: false, code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED' });
  });

  it('caps combat at 22 and keeps public_command distinct from sandbox and player_action', () => {
    const combat = (count: number): M5BudgetEmission[] => [
      ...monthOpen(),
      ...Array.from({ length: count }, () => item('combat', 'combat_command', 'combat')),
    ];
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0, emissions: combat(22),
    })).toEqual({ ok: true });
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0, emissions: combat(23),
    })).toMatchObject({ ok: false });

    const sandbox = Array.from({ length: 64 }, (_, index) =>
      item('sandbox', 'sandbox_command', `sandbox_${index}`));
    expect(checkM5EventBudget({
      monthIndex: 0, historyComplete: true, unclassifiedLegacyEvents: 0, emissions: sandbox,
    })).toEqual({ ok: true });
    expect(checkM5EventBudget({
      monthIndex: 0, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [...sandbox, item('sandbox', 'sandbox_command', 'sandbox_64')],
    })).toMatchObject({ ok: false });

    const playerActions = Array.from({ length: 64 }, (_, index) =>
      item('player_action', 'player_action_command', `player_${index}`));
    expect(checkM5EventBudget({
      monthIndex: 0, historyComplete: true, unclassifiedLegacyEvents: 0, emissions: playerActions,
    })).toEqual({ ok: true });
    expect(checkM5EventBudget({
      monthIndex: 0, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [...playerActions, item('player_action', 'player_action_command', 'player_64')],
    })).toMatchObject({ ok: false });
  });

  it('caps month zero at 512 initialization and 832 total events', () => {
    const initialization = Array.from({ length: 512 }, () =>
      item('initialization', 'initialization', null));
    const migration = Array.from({ length: 35 }, () => item('migration', 'migration', null));
    const publicEvents = Array.from({ length: 285 }, (_, index) =>
      item('public_command', 'ordinary_command', `cmd_${Math.floor(index / 5)}`));
    expect(checkM5EventBudget({
      monthIndex: 0, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [...initialization, ...migration, ...publicEvents],
    })).toEqual({ ok: true });
    expect(checkM5EventBudget({
      monthIndex: 0, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [...initialization, ...migration,
        ...publicEvents, item('public_command', 'ordinary_command', 'cmd_57')],
    })).toMatchObject({ ok: false });

    expect(checkM5EventBudget({
      monthIndex: 0, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [...initialization, item('initialization', 'initialization', null)],
    })).toMatchObject({ ok: false });
  });
});

describe('M5 command event-group caps', () => {
  it('enforces ordinary, captivity, player-action and sandbox per-command caps', () => {
    const ordinary5 = [
      ...monthOpen(),
      ...Array.from({ length: 5 }, () => item('public_command', 'ordinary_command', 'cmd')),
    ];
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0, emissions: ordinary5,
    })).toEqual({ ok: true });
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [...ordinary5, item('public_command', 'ordinary_command', 'cmd')],
    })).toMatchObject({ ok: false, code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED' });

    for (const [budgetClass, source] of [
      ['captivity', 'captivity_command'],
      ['player_action', 'player_action_command'],
      ['sandbox', 'sandbox_command'],
    ] as const) {
      const base = budgetClass === 'captivity'
        ? monthOpen()
        : [];
      const monthIndex = budgetClass === 'captivity' ? 1 : 0;
      expect(checkM5EventBudget({
        monthIndex, historyComplete: true, unclassifiedLegacyEvents: 0,
        emissions: [...base, item(budgetClass, source, 'cmd')],
      })).toEqual({ ok: true });
      expect(checkM5EventBudget({
        monthIndex, historyComplete: true, unclassifiedLegacyEvents: 0,
        emissions: [...base, item(budgetClass, source, 'cmd'), item(budgetClass, source, 'cmd')],
      })).toMatchObject({ ok: false });
    }
  });

  const combatCascade = (counts: {
    readonly combat: number;
    readonly inherited: number;
    readonly politics: number;
    readonly contracts: number;
    readonly captivity: number;
    readonly clanLeadership: number;
  }): M5BudgetEmission[] => [
    ...Array.from({ length: counts.combat }, () => item('combat', 'combat_command', 'combat')),
    ...Array.from({ length: counts.inherited }, () => item('inherited_pipeline', 'combat_command', 'combat')),
    ...Array.from({ length: counts.politics }, () => item('politics_monthly', 'combat_command', 'combat')),
    ...Array.from({ length: counts.contracts }, (_, index) =>
      item('contract_monthly', 'combat_command', 'combat', `contract_${Math.floor(index / 2)}`)),
    ...Array.from({ length: counts.captivity }, () => item('captivity', 'combat_command', 'combat')),
    ...Array.from({ length: counts.clanLeadership }, () => item('clan_leadership', 'combat_command', 'combat')),
  ];

  it('accepts the 334-event combat cascade at 128 captivity and rejects a 335th event', () => {
    const cascade: M5BudgetEmission[] = [
      ...monthOpen(),
      ...combatCascade({ combat: 22, inherited: 7, politics: 77, contracts: 96, captivity: 128, clanLeadership: 4 }),
    ];
    expect(M5_MAX_COMBAT_COMMAND_EVENTS).toBe(334);
    expect(cascade.length).toBe(M5_MAX_COMBAT_COMMAND_EVENTS + monthOpen().length);
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0, emissions: cascade,
    })).toEqual({ ok: true });
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [...cascade, item('captivity', 'combat_command', 'combat')],
    })).toMatchObject({ ok: false });
  });

  it('accepts every legal 3v3 cascade within the 128-living component caps', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 22 }),
      fc.integer({ min: 0, max: 7 }),
      fc.integer({ min: 0, max: 77 }),
      fc.integer({ min: 0, max: 96 }),
      fc.integer({ min: 0, max: 128 }),
      fc.integer({ min: 0, max: 4 }),
      (combat, inherited, politics, contracts, captivity, clanLeadership) => {
        const cascade = combatCascade({ combat, inherited, politics, contracts, captivity, clanLeadership });
        expect(cascade.length).toBeLessThanOrEqual(M5_MAX_COMBAT_COMMAND_EVENTS);
        expect(checkM5EventBudget({
          monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
          emissions: [...monthOpen(), ...cascade],
        })).toEqual({ ok: true });
      },
    ), { seed: 20261215, numRuns: 50 });
  });

  it('enforces the per-contract monthly event boundary at exactly five events', () => {
    const contractEvents = (count: number): M5BudgetEmission[] =>
      Array.from({ length: count }, () => item('contract_monthly', 'advance', 'advance', 'contract_a'));
    expect(M5_MAX_MONTHLY_CONTRACT_EVENTS).toBe(5);
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [...monthOpen(), ...contractEvents(M5_MAX_MONTHLY_CONTRACT_EVENTS)],
    })).toEqual({ ok: true });
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [...monthOpen(), ...contractEvents(M5_MAX_MONTHLY_CONTRACT_EVENTS + 1)],
    })).toMatchObject({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
  });

  it('enforces exactly 64 execution IDs and reserves one for advance', () => {
    expect(M5_MAX_PUBLIC_COMMAND_EXECUTIONS).toBe(64);
    expect(M5_MAX_ACTIVE_CONTRACTS).toBe(48);
    expect(M5_MAX_ORDINARY_COMMAND_EVENTS).toBe(5);

    const sixtyThree = Array.from({ length: 315 }, (_, index) =>
      item('public_command', 'ordinary_command', `cmd_${Math.floor(index / 5)}`));
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [...sixtyThree, ...monthOpen()],
    })).toEqual({ ok: true });

    const sixtyFour = Array.from({ length: 315 }, (_, index) =>
      item('public_command', 'ordinary_command', `cmd_${index < 300 ? Math.floor(index / 5) : 60 + Math.floor((index - 300) / 4)}`));
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [...sixtyFour, ...monthOpen()],
    })).toMatchObject({ ok: false });
  });
});

describe('M5 migration month and fail-closed guards', () => {
  it('caps legacy events at 97 and migration class at 35', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: M5_MAX_UNCLASSIFIED_LEGACY_EVENTS }), (legacy) => {
      expect(checkM5EventBudget({
        monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: legacy,
        emissions: [item('migration', 'migration', null)],
      })).toEqual({ ok: true });
    }), { seed: 20261215, numRuns: 50 });
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: M5_MAX_UNCLASSIFIED_LEGACY_EVENTS + 1,
      emissions: [item('migration', 'migration', null)],
    })).toMatchObject({ ok: false });
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 1,
      emissions: [],
    })).toMatchObject({ ok: false });

    const migrationRows = Array.from({ length: M5_MAX_MIGRATION_EVENTS }, () =>
      item('migration', 'migration', null));
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0, emissions: migrationRows,
    })).toEqual({ ok: true });
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [...migrationRows, item('migration', 'migration', null)],
    })).toMatchObject({ ok: false });
  });

  it('uses effectiveTotal = max(nominal, sourceMonth + migrationEventCount)', () => {
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
      migrationSourceMonthEventCount: M5_MAX_MIGRATION_SOURCE_MONTH_EVENTS,
      emissions: [item('migration', 'migration', null)],
    })).toEqual({ ok: true });
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
      migrationSourceMonthEventCount: M5_MAX_MIGRATION_SOURCE_MONTH_EVENTS + 1,
      emissions: [item('migration', 'migration', null)],
    })).toMatchObject({ ok: false });
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
      migrationSourceMonthEventCount: 1,
      emissions: [],
    })).toMatchObject({ ok: false });
  });

  it('fails closed on source/class mismatches, missing advance and malformed input', () => {
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [item('public_command', 'advance', 'advance')],
    })).toMatchObject({ ok: false });
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [...monthOpen(), item('combat', 'ordinary_command', 'cmd')],
    })).toMatchObject({ ok: false });
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [...monthOpen(), item('sandbox', 'ordinary_command', 'cmd')],
    })).toMatchObject({ ok: false });
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [...monthOpen(), item('player_action', 'ordinary_command', 'cmd')],
    })).toMatchObject({ ok: false });
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [...monthOpen(), item('clan_leadership', 'ordinary_command', 'cmd')],
    })).toMatchObject({ ok: false });
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [item('initialization', 'initialization', null)],
    })).toMatchObject({ ok: false });
    expect(checkM5EventBudget({
      monthIndex: 0, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [item('combat', 'combat_command', 'combat')],
    })).toMatchObject({ ok: false });
    expect(checkM5EventBudget({
      monthIndex: 0, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [item('inherited_pipeline', 'advance', 'advance')],
    })).toMatchObject({ ok: false });
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [item('public_command', 'ordinary_command', 'cmd')],
    })).toMatchObject({ ok: false });
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: false, unclassifiedLegacyEvents: 0, emissions: [],
    })).toMatchObject({ ok: false });
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: -1, emissions: [],
    })).toMatchObject({ ok: false });
    expect(checkM5EventBudget({
      monthIndex: 1, historyComplete: true, unclassifiedLegacyEvents: 0,
      emissions: [...monthOpen(), item('economy_monthly', 'advance', 'advance', null, 'settlement_0')],
    })).toMatchObject({ ok: false });
  });
});
