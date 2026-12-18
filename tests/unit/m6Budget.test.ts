import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  M6_BUDGET_SOURCE_CLASSES,
  M6_CAPTIVITY_CAP,
  M6_CLAN_LEADERSHIP_CAP,
  M6_COMBAT_CAP,
  M6_CONTRACT_MONTHLY_CAP,
  M6_ECONOMY_MONTHLY_CAP,
  M6_ENCOUNTER_MONTH_ENVELOPE,
  M6_HEALTH_MONTHLY_CAP,
  M6_INDEPENDENT_CLASS_CAP_SUM,
  M6_INHERITED_PIPELINE_CAP,
  M6_INSTITUTION_MONTHLY_CAP,
  M6_KNOWLEDGE_MONTHLY_CAP,
  M6_MONTHLY_CLASS_CAPS,
  M6_NATION_MONTHLY_CAP,
  M6_NO_ENCOUNTER_MONTH_ENVELOPE,
  M6_PLAYER_ACTION_CAP,
  M6_POLITICS_MONTHLY_CAP,
  M6_PUBLIC_COMMAND_CAP,
  M6_PUBLIC_COMMAND_ENCOUNTER_CAP,
  M6_PUBLIC_COMMAND_MONTH_ZERO_CAP,
  M6_SANDBOX_CAP,
  M6_VILLAGE_MONTHLY_CAP,
  M6_WAR_MONTHLY_CAP,
  checkM6EventBudget,
  isM6BudgetClassAllowedForSource,
  type M6BudgetEmission,
} from '../../src/simulation/core/m6Budget';
import { isM5BudgetClassAllowedForSource } from '../../src/simulation/core/m5Budget';
import { M5_EVENT_BUDGET_CLASSES } from '../../src/simulation/core/m5Types';
import * as M6 from '../../src/simulation/core/m6Types';

const M5_SOURCES = [
  'ordinary_command', 'player_action_command', 'sandbox_command', 'combat_command',
  'captivity_command', 'advance', 'initialization', 'migration',
] as const;

const M6_NEW_CLASSES = [
  'institution_monthly', 'village_monthly', 'knowledge_monthly', 'nation_monthly', 'war_monthly',
] as const;

const NEW_CLASS_CAPS = {
  institution_monthly: M6_INSTITUTION_MONTHLY_CAP,
  village_monthly: M6_VILLAGE_MONTHLY_CAP,
  knowledge_monthly: M6_KNOWLEDGE_MONTHLY_CAP,
  nation_monthly: M6_NATION_MONTHLY_CAP,
  war_monthly: M6_WAR_MONTHLY_CAP,
} as const;

const item = (
  budgetClass: M6BudgetEmission['budgetClass'],
  source: M6BudgetEmission['source'],
  commandExecutionId: string | null,
  contractId: string | null = null,
  settlementId: string | null = null,
): M6BudgetEmission => ({ budgetClass, source, commandExecutionId, contractId, settlementId });

const monthOpen = (settlementCount = 6): M6BudgetEmission[] => [
  item('inherited_pipeline', 'advance', 'advance'),
  ...Array.from({ length: settlementCount }, (_, index) =>
    item('economy_monthly', 'advance', 'advance', null, `settlement_${index}`)),
];

const check = (emissions: M6BudgetEmission[], monthIndex = 1, extra: {
  unclassifiedLegacyEvents?: number;
  migrationSourceMonthEventCount?: number;
} = {}) => checkM6EventBudget({
  monthIndex,
  historyComplete: true,
  unclassifiedLegacyEvents: extra.unclassifiedLegacyEvents ?? 0,
  ...(extra.migrationSourceMonthEventCount === undefined
    ? {}
    : { migrationSourceMonthEventCount: extra.migrationSourceMonthEventCount }),
  emissions,
});

describe('M6 event budget frozen arithmetic', () => {
  it('recomputes the §7 budget table from first principles', () => {
    expect(M6_INHERITED_PIPELINE_CAP).toBe(10 * 64 + 4 * (128 - 2 * 64) + 2);
    expect(M6_INHERITED_PIPELINE_CAP).toBe(642);
    expect(M6_ECONOMY_MONTHLY_CAP).toBe(10);
    expect(M6_CONTRACT_MONTHLY_CAP).toBe(48 * 5);
    expect(M6_CONTRACT_MONTHLY_CAP).toBe(240);
    expect(M6_POLITICS_MONTHLY_CAP).toBe(64 + 10 + 10 + 1);
    expect(M6_POLITICS_MONTHLY_CAP).toBe(85);
    expect(M6_PUBLIC_COMMAND_CAP).toBe((64 - 1) * 5);
    expect(M6_PUBLIC_COMMAND_CAP).toBe(315);
    expect(M6_PUBLIC_COMMAND_ENCOUNTER_CAP).toBe((64 - 2) * 5);
    expect(M6_PUBLIC_COMMAND_ENCOUNTER_CAP).toBe(310);
    expect(M6_PUBLIC_COMMAND_MONTH_ZERO_CAP).toBe(64 * 5);
    expect(M6_PUBLIC_COMMAND_MONTH_ZERO_CAP).toBe(320);
    expect(M6_COMBAT_CAP).toBe(22);
    expect(M6_CAPTIVITY_CAP).toBe(128 * 2);
    expect(M6_CAPTIVITY_CAP).toBe(256);
    expect(M6_HEALTH_MONTHLY_CAP).toBe(128);
    expect(M6_CLAN_LEADERSHIP_CAP).toBe(4);
    expect(M6_SANDBOX_CAP).toBe(64);
    expect(M6_PLAYER_ACTION_CAP).toBe(64);
    expect(M6_INSTITUTION_MONTHLY_CAP).toBe(30 * 3);
    expect(M6_INSTITUTION_MONTHLY_CAP).toBe(90);
    expect(M6_VILLAGE_MONTHLY_CAP).toBe(1);
    expect(M6_KNOWLEDGE_MONTHLY_CAP).toBe(10 + 10 + 12 + 12 + 10);
    expect(M6_KNOWLEDGE_MONTHLY_CAP).toBe(54);
    expect(M6_NATION_MONTHLY_CAP).toBe(1 + 4 + 10 + 8);
    expect(M6_NATION_MONTHLY_CAP).toBe(23);
    expect(M6_WAR_MONTHLY_CAP).toBe(4 + 4 + 8 + 4);
    expect(M6_WAR_MONTHLY_CAP).toBe(20);

    const independentSum = M6_INHERITED_PIPELINE_CAP + M6_ECONOMY_MONTHLY_CAP
      + M6_CONTRACT_MONTHLY_CAP + M6_POLITICS_MONTHLY_CAP + M6_PUBLIC_COMMAND_CAP
      + M6_COMBAT_CAP + M6_CAPTIVITY_CAP + M6_HEALTH_MONTHLY_CAP + M6_CLAN_LEADERSHIP_CAP
      + M6_SANDBOX_CAP + M6_PLAYER_ACTION_CAP + M6_INSTITUTION_MONTHLY_CAP
      + M6_VILLAGE_MONTHLY_CAP + M6_KNOWLEDGE_MONTHLY_CAP + M6_NATION_MONTHLY_CAP
      + M6_WAR_MONTHLY_CAP;
    expect(independentSum).toBe(2_018);
    expect(M6_INDEPENDENT_CLASS_CAP_SUM).toBe(independentSum);
    expect(M6_INDEPENDENT_CLASS_CAP_SUM).toBe(1_818 - 6 + 10 - 77 + 85 + 188);

    expect(M6_ENCOUNTER_MONTH_ENVELOPE).toBe(independentSum - M6_PUBLIC_COMMAND_CAP + M6_PUBLIC_COMMAND_ENCOUNTER_CAP);
    expect(M6_ENCOUNTER_MONTH_ENVELOPE).toBe(2_013);
    expect(M6_NO_ENCOUNTER_MONTH_ENVELOPE).toBe(independentSum - M6_COMBAT_CAP);
    expect(M6_NO_ENCOUNTER_MONTH_ENVELOPE).toBe(1_996);

    expect(M6.M6_MONTH_EVENT_CAP).toBe(independentSum + 32);
    expect(M6.M6_MONTH_EVENT_CAP).toBe(2_050);
    expect(M6.M6_MAX_EVENTS).toBe(2_050);
    expect(M6.M6_MAX_EVENTS).toBeGreaterThanOrEqual(M6.M6_MONTH_EVENT_CAP);

    expect(M6.M6_MAX_INITIALIZATION_EVENTS).toBe(512 + 6);
    expect(M6.M6_MAX_INITIALIZATION_EVENTS).toBe(518);
    expect(M6.M6_MONTH_ZERO_ENVELOPE).toBe(M6.M6_MAX_INITIALIZATION_EVENTS + 64 * 5);
    expect(M6.M6_MONTH_ZERO_ENVELOPE).toBe(838);

    expect(M6.M6_MAX_MIGRATION_EVENTS).toBe(35 + 1 + 6);
    expect(M6.M6_MAX_MIGRATION_EVENTS).toBe(42);
    expect(M6.M6_MAX_MIGRATION_SOURCE_MONTH_EVENTS).toBe(1_850);

    expect(M6.M6_MAX_ADVANCE_RESULT_EVENTS).toBe(M6.M6_MONTH_EVENT_CAP * 600);
    expect(M6.M6_MAX_ADVANCE_RESULT_EVENTS).toBe(1_230_000);

    expect(M6.M6_LEDGER_MONTHLY_CAP).toBe(468 + 16 + 20 + 20 + 4 + 4 + 8);
    expect(M6.M6_LEDGER_MONTHLY_CAP).toBe(540);
    expect(M6.M6_LEDGER_MONTH_ZERO_CAP).toBe(256);
    expect(M6.M6_LEDGER_RETENTION_TAIL_CAP).toBe(M6.M6_LEDGER_MONTHLY_CAP * 2);
    expect(M6.M6_LEDGER_RETENTION_TAIL_CAP).toBe(1_080);
    expect(M6.M6_MAX_LEDGER_ENTRIES).toBe(M6.M6_LEDGER_RETENTION_TAIL_CAP);

    expect(M6.M6_MAX_COMBAT_COMMAND_EVENTS).toBe(22 + 7 + 85 + 96 + 128 + 4);
    expect(M6.M6_MAX_COMBAT_COMMAND_EVENTS).toBe(342);
    expect(M6.M6_MAX_ACCOUNTS).toBe(10 * 3 + 48);
    expect(M6.M6_MAX_ACCOUNTS).toBe(78);
  });

  it('freezes 18 monthly budget classes and an isomorphic source pairing table', () => {
    expect(M6.M6_EVENT_BUDGET_CLASSES).toHaveLength(18);
    expect(M6.M6_EVENT_BUDGET_CLASSES).toHaveLength(18);
    expect(new Set(M6.M6_EVENT_BUDGET_CLASSES).size).toBe(18);
    expect(Object.keys(M6_MONTHLY_CLASS_CAPS).sort()).toEqual([...M6.M6_EVENT_BUDGET_CLASSES].sort());
    expect(Object.keys(M6_BUDGET_SOURCE_CLASSES).sort()).toEqual([...M5_SOURCES].sort());
    expect([...M6.M6_EVENT_BUDGET_CLASSES].slice(-5)).toEqual([...M6_NEW_CLASSES]);

    for (const budgetClass of M5_EVENT_BUDGET_CLASSES) {
      for (const source of M5_SOURCES) {
        expect(
          isM6BudgetClassAllowedForSource(source, budgetClass),
          `${source} -> ${budgetClass}`,
        ).toBe(isM5BudgetClassAllowedForSource(source as never, budgetClass as never));
      }
    }
    for (const budgetClass of M6_NEW_CLASSES) {
      for (const source of M5_SOURCES) {
        expect(isM6BudgetClassAllowedForSource(source, budgetClass), `${source} -> ${budgetClass}`)
          .toBe(source === 'advance');
      }
    }
    fc.assert(fc.property(
      fc.constantFrom(...M6.M6_EVENT_BUDGET_CLASSES),
      fc.constantFrom(...M5_SOURCES),
      (budgetClass, source) => {
        const expected = M6_NEW_CLASSES.includes(budgetClass as never)
          ? source === 'advance'
          : isM5BudgetClassAllowedForSource(source as never, budgetClass as never);
        expect(isM6BudgetClassAllowedForSource(source, budgetClass)).toBe(expected);
      },
    ), { seed: 20261217, numRuns: 100 });
  });
});

describe('M6 monthly class caps', () => {
  it('accepts exact caps and rejects one over for every budget class', () => {
    expect(check([...monthOpen(), ...Array.from({ length: 641 }, () => item('inherited_pipeline', 'advance', 'advance'))])).toEqual({ ok: true });
    expect(check([...monthOpen(), ...Array.from({ length: 642 }, () => item('inherited_pipeline', 'advance', 'advance'))])).toMatchObject({ ok: false });

    const contracts = Array.from({ length: 240 }, (_, index) =>
      item('contract_monthly', 'advance', 'advance', `contract_${Math.floor(index / 5)}`));
    expect(check([...monthOpen(), ...contracts])).toEqual({ ok: true });
    expect(check([...monthOpen(), ...contracts, item('contract_monthly', 'advance', 'advance', 'contract_48')])).toMatchObject({ ok: false });

    expect(check([...monthOpen(), ...Array.from({ length: 85 }, () => item('politics_monthly', 'advance', 'advance'))])).toEqual({ ok: true });
    expect(check([...monthOpen(), ...Array.from({ length: 86 }, () => item('politics_monthly', 'advance', 'advance'))])).toMatchObject({ ok: false });

    expect(check([...monthOpen(), ...Array.from({ length: 256 }, () => item('captivity', 'advance', 'advance'))])).toEqual({ ok: true });
    expect(check([...monthOpen(), ...Array.from({ length: 257 }, () => item('captivity', 'advance', 'advance'))])).toMatchObject({ ok: false });

    expect(check([...monthOpen(), ...Array.from({ length: 128 }, () => item('health_monthly', 'advance', 'advance'))])).toEqual({ ok: true });
    expect(check([...monthOpen(), ...Array.from({ length: 129 }, () => item('health_monthly', 'advance', 'advance'))])).toMatchObject({ ok: false });

    expect(check([...monthOpen(), ...Array.from({ length: 4 }, () => item('clan_leadership', 'advance', 'advance'))])).toEqual({ ok: true });
    expect(check([...monthOpen(), ...Array.from({ length: 5 }, () => item('clan_leadership', 'advance', 'advance'))])).toMatchObject({ ok: false });

    for (const budgetClass of M6_NEW_CLASSES) {
      const cap = NEW_CLASS_CAPS[budgetClass];
      expect(check([...monthOpen(), ...Array.from({ length: cap }, () => item(budgetClass, 'advance', 'advance'))]))
        .toEqual({ ok: true });
      expect(check([...monthOpen(), ...Array.from({ length: cap + 1 }, () => item(budgetClass, 'advance', 'advance'))]))
        .toMatchObject({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    }
  });

  it('caps economy_monthly at 10 distinct settlements and requires 6..10 in an advance', () => {
    const advance = [
      item('inherited_pipeline', 'advance', 'advance'),
      ...Array.from({ length: 10 }, (_, index) =>
        item('economy_monthly', 'advance', 'advance', null, `settlement_${index}`)),
    ];
    expect(check(advance)).toEqual({ ok: true });
    expect(check([
      item('inherited_pipeline', 'advance', 'advance'),
      ...Array.from({ length: 11 }, (_, index) =>
        item('economy_monthly', 'advance', 'advance', null, `settlement_${index}`)),
    ])).toMatchObject({ ok: false });
    expect(check([
      item('inherited_pipeline', 'advance', 'advance'),
      ...Array.from({ length: 9 }, (_, index) =>
        item('economy_monthly', 'advance', 'advance', null, `settlement_${index}`)),
      item('economy_monthly', 'advance', 'advance', null, 'settlement_0'),
    ])).toMatchObject({ ok: false });
    expect(check([
      item('inherited_pipeline', 'advance', 'advance'),
      ...Array.from({ length: 5 }, (_, index) =>
        item('economy_monthly', 'advance', 'advance', null, `settlement_${index}`)),
    ])).toMatchObject({ ok: false });
  });

  it('caps public_command at 315 ordinary / 310 encounter / 320 month-zero events', () => {
    const publicEvents = (count: number, perCommand = 5, prefix = 'cmd') => Array.from({ length: count }, (_, index) =>
      item('public_command', 'ordinary_command', `${prefix}_${Math.floor(index / perCommand)}`));

    expect(check([...monthOpen(), ...publicEvents(315)])).toEqual({ ok: true });
    expect(check([...monthOpen(), ...publicEvents(316)])).toMatchObject({ ok: false, code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED' });

    expect(check([...monthOpen(), ...publicEvents(310), item('combat', 'combat_command', 'combat')])).toEqual({ ok: true });
    expect(check([...monthOpen(), ...publicEvents(311), item('combat', 'combat_command', 'combat')]))
      .toMatchObject({ ok: false, code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED' });

    expect(check(publicEvents(320, 5, 'cmd0'), 0)).toEqual({ ok: true });
    expect(check(publicEvents(321, 5, 'cmd0'), 0)).toMatchObject({ ok: false, code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED' });
  });

  it('caps combat at 22 and keeps sandbox/player_action distinct', () => {
    const combat = (count: number): M6BudgetEmission[] => [
      ...monthOpen(),
      ...Array.from({ length: count }, () => item('combat', 'combat_command', 'combat')),
    ];
    expect(check(combat(22))).toEqual({ ok: true });
    expect(check(combat(23))).toMatchObject({ ok: false });

    const sandbox = Array.from({ length: 64 }, (_, index) => item('sandbox', 'sandbox_command', `sandbox_${index}`));
    expect(check(sandbox, 0)).toEqual({ ok: true });
    expect(check([...sandbox, item('sandbox', 'sandbox_command', 'sandbox_64')], 0)).toMatchObject({ ok: false });

    const playerActions = Array.from({ length: 64 }, (_, index) =>
      item('player_action', 'player_action_command', `player_${index}`));
    expect(check(playerActions, 0)).toEqual({ ok: true });
    expect(check([...playerActions, item('player_action', 'player_action_command', 'player_64')], 0)).toMatchObject({ ok: false });
  });

  it('caps month zero at 518 initialization and an 838 event envelope', () => {
    const initialization = (count: number) => Array.from({ length: count }, () => item('initialization', 'initialization', null));
    expect(check(initialization(518), 0)).toEqual({ ok: true });
    expect(check(initialization(519), 0)).toMatchObject({ ok: false });

    const migration = (count: number) => Array.from({ length: count }, () => item('migration', 'migration', null));
    const publicEvents = (count: number) => Array.from({ length: count }, (_, index) =>
      item('public_command', 'ordinary_command', `cmd_${Math.floor(index / 5)}`));
    expect(check([...initialization(518), ...migration(42), ...publicEvents(278)], 0)).toEqual({ ok: true });
    expect(check([...initialization(518), ...migration(42), ...publicEvents(279)], 0)).toMatchObject({ ok: false });
    expect(check([...initialization(518), ...migration(43)], 0)).toMatchObject({ ok: false });
    expect(check([...initialization(518), ...migration(42), ...publicEvents(320)], 0)).toMatchObject({ ok: false });
  });

  it('caps the combat command cascade at 342 events', () => {
    const cascade = (counts: {
      readonly combat: number;
      readonly inherited: number;
      readonly politics: number;
      readonly contracts: number;
      readonly captivity: number;
      readonly clanLeadership: number;
    }): M6BudgetEmission[] => [
      ...Array.from({ length: counts.combat }, () => item('combat', 'combat_command', 'combat')),
      ...Array.from({ length: counts.inherited }, () => item('inherited_pipeline', 'combat_command', 'combat')),
      ...Array.from({ length: counts.politics }, () => item('politics_monthly', 'combat_command', 'combat')),
      ...Array.from({ length: counts.contracts }, (_, index) =>
        item('contract_monthly', 'combat_command', 'combat', `contract_${Math.floor(index / 2)}`)),
      ...Array.from({ length: counts.captivity }, () => item('captivity', 'combat_command', 'combat')),
      ...Array.from({ length: counts.clanLeadership }, () => item('clan_leadership', 'combat_command', 'combat')),
    ];
    const maxCascade: M6BudgetEmission[] = [
      ...monthOpen(),
      ...cascade({ combat: 22, inherited: 7, politics: 85, contracts: 96, captivity: 128, clanLeadership: 4 }),
    ];
    expect(M6.M6_MAX_COMBAT_COMMAND_EVENTS).toBe(342);
    expect(maxCascade.length).toBe(342 + monthOpen().length);
    expect(check(maxCascade)).toEqual({ ok: true });
    expect(check([...maxCascade, item('captivity', 'combat_command', 'combat')])).toMatchObject({ ok: false });

    fc.assert(fc.property(
      fc.integer({ min: 1, max: 22 }),
      fc.integer({ min: 0, max: 7 }),
      fc.integer({ min: 0, max: 85 }),
      fc.integer({ min: 0, max: 96 }),
      fc.integer({ min: 0, max: 128 }),
      fc.integer({ min: 0, max: 4 }),
      (combat, inherited, politics, contracts, captivity, clanLeadership) => {
        const events = cascade({ combat, inherited, politics, contracts, captivity, clanLeadership });
        expect(events.length).toBeLessThanOrEqual(M6.M6_MAX_COMBAT_COMMAND_EVENTS);
        expect(check([...monthOpen(), ...events])).toEqual({ ok: true });
      },
    ), { seed: 20261217, numRuns: 50 });
  });

  it('enforces the ordinary 5-event command cap and the 64 execution IDs', () => {
    const ordinary5 = [...monthOpen(), ...Array.from({ length: 5 }, () => item('public_command', 'ordinary_command', 'cmd'))];
    expect(check(ordinary5)).toEqual({ ok: true });
    expect(check([...ordinary5, item('public_command', 'ordinary_command', 'cmd')]))
      .toMatchObject({ ok: false, code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED' });

    const sixtyThree = Array.from({ length: 315 }, (_, index) =>
      item('public_command', 'ordinary_command', `cmd_${Math.floor(index / 5)}`));
    expect(check([...sixtyThree, ...monthOpen()])).toEqual({ ok: true });
    const sixtyFour = Array.from({ length: 315 }, (_, index) =>
      item('public_command', 'ordinary_command', `cmd_${index < 300 ? Math.floor(index / 5) : 60 + Math.floor((index - 300) / 4)}`));
    expect(check([...sixtyFour, ...monthOpen()])).toMatchObject({ ok: false });
  });
});

describe('M6 migration month and fail-closed guards', () => {
  it('caps legacy events at 97, migration at 42 and uses the effective total', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: M6.M6_MAX_UNCLASSIFIED_LEGACY_EVENTS }), (legacy) => {
      expect(check([item('migration', 'migration', null)], 1, { unclassifiedLegacyEvents: legacy })).toEqual({ ok: true });
    }), { seed: 20261217, numRuns: 50 });
    expect(check([item('migration', 'migration', null)], 1, {
      unclassifiedLegacyEvents: M6.M6_MAX_UNCLASSIFIED_LEGACY_EVENTS + 1,
    })).toMatchObject({ ok: false });
    expect(check([], 1, { unclassifiedLegacyEvents: 1 })).toMatchObject({ ok: false });

    const migrationRows = (count: number) => Array.from({ length: count }, () => item('migration', 'migration', null));
    expect(check(migrationRows(42))).toEqual({ ok: true });
    expect(check(migrationRows(43))).toMatchObject({ ok: false });

    expect(check([item('migration', 'migration', null)], 1, {
      migrationSourceMonthEventCount: M6.M6_MAX_MIGRATION_SOURCE_MONTH_EVENTS,
    })).toEqual({ ok: true });
    expect(check([item('migration', 'migration', null)], 1, {
      migrationSourceMonthEventCount: M6.M6_MAX_MIGRATION_SOURCE_MONTH_EVENTS + 1,
    })).toMatchObject({ ok: false });
    expect(check([], 1, { migrationSourceMonthEventCount: 1 })).toMatchObject({ ok: false });
  });

  it('fails closed on unknown classes, mismatched sources, missing advance and malformed input', () => {
    expect(check([{ ...item('public_command', 'advance', 'advance'), budgetClass: 'unknown_class' as never }]))
      .toMatchObject({ ok: false });
    expect(check([{ ...item('public_command', 'advance', 'advance'), source: 'unknown_source' as never }]))
      .toMatchObject({ ok: false });
    expect(check([...monthOpen(), item('war_monthly', 'ordinary_command', 'cmd')])).toMatchObject({ ok: false });
    expect(check([...monthOpen(), item('public_command', 'advance', 'advance')])).toMatchObject({ ok: false });
    expect(check([...monthOpen(), item('combat', 'ordinary_command', 'cmd')])).toMatchObject({ ok: false });
    expect(check([...monthOpen(), item('institution_monthly', 'advance', 'advance')])).toEqual({ ok: true });
    expect(check([item('initialization', 'initialization', null)], 1)).toMatchObject({ ok: false });
    expect(check([item('combat', 'combat_command', 'combat')], 0)).toMatchObject({ ok: false });
    expect(check([item('inherited_pipeline', 'advance', 'advance')], 0)).toMatchObject({ ok: false });
    expect(check([item('public_command', 'ordinary_command', 'cmd')])).toMatchObject({ ok: false });
    expect(check([], 1, { unclassifiedLegacyEvents: -1 })).toMatchObject({ ok: false });
    expect(checkM6EventBudget({
      monthIndex: 1, historyComplete: false, unclassifiedLegacyEvents: 0, emissions: [],
    })).toMatchObject({ ok: false });
    expect(check([...monthOpen(), item('economy_monthly', 'advance', 'advance', null, 'settlement_0')]))
      .toMatchObject({ ok: false });
  });

  it('accepts any legal mix of the 5 new monthly classes and rejects one over any cap', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: M6_INSTITUTION_MONTHLY_CAP }),
      fc.integer({ min: 0, max: M6_VILLAGE_MONTHLY_CAP }),
      fc.integer({ min: 0, max: M6_KNOWLEDGE_MONTHLY_CAP }),
      fc.integer({ min: 0, max: M6_NATION_MONTHLY_CAP }),
      fc.integer({ min: 0, max: M6_WAR_MONTHLY_CAP }),
      (institutions, villages, knowledge, nations, wars) => {
        const events = [
          ...monthOpen(),
          ...Array.from({ length: institutions }, () => item('institution_monthly', 'advance', 'advance')),
          ...Array.from({ length: villages }, () => item('village_monthly', 'advance', 'advance')),
          ...Array.from({ length: knowledge }, () => item('knowledge_monthly', 'advance', 'advance')),
          ...Array.from({ length: nations }, () => item('nation_monthly', 'advance', 'advance')),
          ...Array.from({ length: wars }, () => item('war_monthly', 'advance', 'advance')),
        ];
        expect(check(events)).toEqual({ ok: true });
      },
    ), { seed: 20261217, numRuns: 50 });
    fc.assert(fc.property(
      fc.constantFrom(...M6_NEW_CLASSES),
      fc.integer({ min: 1, max: 10 }),
      (budgetClass, excess) => {
        const events = [...monthOpen(), ...Array.from({ length: NEW_CLASS_CAPS[budgetClass] + excess }, () =>
          item(budgetClass, 'advance', 'advance'))];
        expect(check(events)).toMatchObject({ ok: false });
      },
    ), { seed: 20261217, numRuns: 50 });
  });
});
