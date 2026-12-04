import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { MAX_MONTH_INDEX } from '../../src/simulation/core/clock';
import { M3_MAX_LIVING_CHARACTERS } from '../../src/simulation/core/types';
import {
  checkM3EventBudget,
  checkM3LedgerDetailSuffixBudget,
  checkM3LedgerMonthBudget,
  M3_MAX_ACTIVE_CONTRACTS,
  M3_MAX_MONTHLY_CONTRACT_EVENTS,
  M3_MAX_PUBLIC_COMMAND_EVENTS,
  M3_MONTH_EVENT_CAP,
  M3_ORDINARY_MONTH_ENVELOPE,
  M3_PUBLIC_COMMAND_EXECUTION_CAP,
  type M3BudgetEmission,
} from '../../src/simulation/core/m3Budget';
import { monthlyContractBundles, publicCommandBundles, type EventBundle } from './m3EventBudgetCatalog';

function checkBudget(input: Omit<Parameters<typeof checkM3EventBudget>[0], 'legacyEventCount' | 'activeContractIdsAtMonthEntry'> & {
  readonly legacyEventCount?: number;
  readonly activeContractIdsAtMonthEntry?: readonly string[];
}) {
  const rows = Array.isArray(input.emissions) ? input.emissions : [];
  const emittedIds = [...new Set(rows.map((item) => item?.contractId).filter((id): id is string => typeof id === 'string'))];
  const activeContractIdsAtMonthEntry = input.activeContractIdsAtMonthEntry ?? emittedIds;
  const { legacyEventCount, ...budgetInput } = input;
  return checkM3EventBudget({ ...budgetInput, legacyEventCount: legacyEventCount ?? 0, activeContractIdsAtMonthEntry });
}

const emission = (
  budgetClass: M3BudgetEmission['budgetClass'],
  source: M3BudgetEmission['source'],
  commandExecutionId: string | null,
  contractId: string | null = null,
  settlementId: string | null = null,
): M3BudgetEmission => ({ budgetClass, source, commandExecutionId, contractId, settlementId });

function fullOrdinaryEnvelope(): M3BudgetEmission[] {
  const rows: M3BudgetEmission[] = [emission('inherited_pipeline', 'monthly', 'advance-0')];
  rows.push(...Array.from({ length: 321 }, () => emission('inherited_pipeline', 'monthly', 'advance-0')));
  rows.push(...Array.from({ length: 6 }, (_, i) => emission('economy_monthly', 'monthly', 'advance-0', null, `settlement-${i}`)));
  for (let contract = 0; contract < 48; contract += 1) {
    rows.push(...Array.from({ length: 5 }, () => emission('contract_monthly', 'monthly', 'advance-0', `contract-${contract}`)));
  }
  rows.push(...Array.from({ length: 77 }, () => emission('politics_monthly', 'monthly', 'advance-0')));
  for (let command = 0; command < 63; command += 1) {
    rows.push(...Array.from({ length: 5 }, () => emission('public_command', 'public_command', `command-${command}`)));
  }
  return rows;
}

describe('M3 shared event and ledger budget contract', () => {
  it('keeps the approved nominal and allocated event envelopes explicit', () => {
    expect(M3_MONTH_EVENT_CAP).toBe(1_000);
    expect(M3_ORDINARY_MONTH_ENVELOPE).toBe(960);
  });

  it('accepts the selected exact ordinary-month envelope', () => {
    expect(checkBudget({ monthIndex: 1, historyComplete: true, emissions: fullOrdinaryEnvelope() })).toEqual({ ok: true });
  });

  it('bounds the inherited M2 pipeline across generated living and teaching-pair partitions', () => {
    const pipelineBound = (living: number, teachingPairs: number) =>
      1 + teachingPairs * 10 + (living - teachingPairs * 2) * 4 + 1;
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 64 }).chain((living) => fc.integer({ min: 0, max: Math.floor(living / 2) })
        .map((teachingPairs) => ({ living, teachingPairs }))),
      ({ living, teachingPairs }) => {
        expect(pipelineBound(living, teachingPairs)).toBeLessThanOrEqual(322);
      },
    ), { seed: 20261203, numRuns: 256, examples: [[{ living: 64, teachingPairs: 32 }]] });
    expect(pipelineBound(64, 0)).toBe(258);
    expect(pipelineBound(64, 32)).toBe(322);
  });

  it('closes the 960-event category envelope for generated in-bound counts', () => {
    fc.assert(fc.property(
      fc.record({
        inherited: fc.integer({ min: 0, max: 322 }),
        economy: fc.constant(6),
        contracts: fc.integer({ min: 0, max: 240 }),
        politics: fc.integer({ min: 0, max: 77 }),
        publicEvents: fc.integer({ min: 0, max: 315 }),
      }),
      ({ inherited, economy, contracts, politics, publicEvents }) => {
        expect(inherited + economy + contracts + politics + publicEvents).toBeLessThanOrEqual(M3_ORDINARY_MONTH_ENVELOPE);
        const rows = [
          ...Array.from({ length: inherited }, () => emission('inherited_pipeline', 'monthly', 'advance-0')),
          ...Array.from({ length: economy }, (_, index) => emission('economy_monthly', 'monthly', 'advance-0', null, `settlement-${index}`)),
          ...Array.from({ length: contracts }, (_, index) => emission('contract_monthly', 'monthly', 'advance-0', `contract-${Math.floor(index / 5)}`)),
          ...Array.from({ length: politics }, () => emission('politics_monthly', 'monthly', 'advance-0')),
          ...Array.from({ length: publicEvents }, (_, index) => emission('public_command', 'public_command', `command-${Math.floor(index / 5)}`)),
        ];
        expect(checkBudget({ monthIndex: 1, historyComplete: true, emissions: rows })).toEqual({ ok: true });
      },
    ), { seed: 20261202, numRuns: 100, examples: [[{ inherited: 322, economy: 6, contracts: 240, politics: 77, publicEvents: 315 }]] });
  });

  it('proves every normative command and monthly contract event bundle fits its selected ceiling', () => {
    const maxPublicBundle = Math.max(...publicCommandBundles.map(({ events }) => events.length));
    const maxLinkedMonthlyBundle = Math.max(...monthlyContractBundles.map(({ events }) => events.length));
    expect(maxPublicBundle).toBe(4);
    expect(maxPublicBundle).toBeLessThanOrEqual(M3_MAX_PUBLIC_COMMAND_EVENTS);
    expect(maxLinkedMonthlyBundle).toBe(M3_MAX_MONTHLY_CONTRACT_EVENTS);
    expect(publicCommandBundles.every(({ events }) => events.every((event) => event.budgetClass === 'public_command'))).toBe(true);
    expect(monthlyContractBundles.every(({ events }) => events.every((event) =>
      event.budgetClass === 'contract_monthly' || event.budgetClass === 'inherited_pipeline'))).toBe(true);
    expect(monthlyContractBundles.find(({ id }) => id === 'npc_travel_and_same_month_death')?.events.map(({ type }) => type))
      .toEqual(['contract_accepted', 'activity_started', 'activity_interrupted', 'contract_failed', 'contract_settled']);
    expect(monthlyContractBundles.find(({ id }) => id === 'npc_travel_and_same_month_death')?.timeline?.map(({ type, budgetClass }) => `${type}:${budgetClass}`))
      .toEqual([
        'contract_accepted:contract_monthly', 'activity_started:contract_monthly', 'activity_interrupted:contract_monthly',
        'contract_failed:contract_monthly', 'contract_settled:contract_monthly', 'character_died:inherited_pipeline',
      ]);
    expect(monthlyContractBundles.find(({ id }) => id === 'npc_travel_interrupted_after_progress')?.timeline?.map(({ type, budgetClass }) => `${type}:${budgetClass}`))
      .toEqual([
        'travel_edge_arrived:inherited_pipeline', 'activity_interrupted:contract_monthly',
        'contract_failed:contract_monthly', 'contract_settled:contract_monthly', 'character_died:inherited_pipeline',
      ]);
    const boundRouteBundle = monthlyContractBundles.find(({ id }) => id === 'bound_route_arrival')!;
    expect(boundRouteBundle.events).toHaveLength(5);
    expect(boundRouteBundle.events.filter((event) => event.budgetClass === 'contract_monthly')).toHaveLength(2);
    expect(monthlyContractBundles.find(({ id }) => id === 'no_feasible_npc')?.events).toEqual([]);
    const signatures = (rows: readonly EventBundle[]) => rows.map(({ id, events }) => [
      id,
      events.map(({ type, budgetClass }) => `${type}:${budgetClass}`),
    ]);
    expect(signatures(publicCommandBundles)).toEqual([
      ['create_birth', ['character_born:public_command', 'parentage_established:public_command', 'character_initialized:public_command']],
      ['set_focus', ['legacy_focus_changed:public_command']],
      ['start_teaching', ['education_started:public_command']],
      ['start_travel', ['activity_started:public_command']],
      ['create_contract', ['contract_created:public_command']],
      ['accept_contract', ['contract_accepted:public_command']],
      ['accept_contract_at_target', ['contract_accepted:public_command', 'goal_cycle_completed:public_command', 'contract_completed:public_command', 'contract_settled:public_command']],
      ['generic_transfer', ['resources_transferred:public_command']],
      ['partial_linked_delivery', ['resources_transferred:public_command', 'contract_delivery_progressed:public_command']],
      ['final_linked_delivery', ['resources_transferred:public_command', 'contract_delivery_progressed:public_command', 'contract_completed:public_command', 'contract_settled:public_command']],
      ['cancel_contract', ['contract_cancelled:public_command', 'contract_settled:public_command']],
      ['cancel_contract_with_route', ['activity_interrupted:public_command', 'contract_cancelled:public_command', 'contract_settled:public_command']],
      ['set_delegation', ['delegation_granted:public_command']],
      ['replace_delegation', ['delegation_revoked:public_command', 'delegation_granted:public_command']],
      ['revoke_delegation', ['delegation_revoked:public_command']],
    ]);
    expect(signatures(monthlyContractBundles)).toEqual([
      ['npc_full_delivery', ['contract_accepted:contract_monthly', 'resources_transferred:contract_monthly', 'contract_delivery_progressed:contract_monthly', 'contract_completed:contract_monthly', 'contract_settled:contract_monthly']],
      ['npc_travel', ['contract_accepted:contract_monthly', 'activity_started:contract_monthly']],
      ['npc_travel_at_target', ['contract_accepted:contract_monthly', 'goal_cycle_completed:contract_monthly', 'contract_completed:contract_monthly', 'contract_settled:contract_monthly']],
      ['bound_route_arrival', ['travel_edge_arrived:inherited_pipeline', 'activity_completed:inherited_pipeline', 'goal_cycle_completed:inherited_pipeline', 'contract_completed:contract_monthly', 'contract_settled:contract_monthly']],
      ['late_arrival_then_failure', ['travel_edge_arrived:inherited_pipeline', 'activity_completed:inherited_pipeline', 'goal_cycle_completed:inherited_pipeline', 'contract_failed:contract_monthly', 'contract_settled:contract_monthly']],
      ['npc_travel_interrupted_after_progress', ['travel_edge_arrived:inherited_pipeline', 'activity_interrupted:contract_monthly', 'contract_failed:contract_monthly', 'contract_settled:contract_monthly']],
      ['npc_travel_interrupted_without_arrival', ['activity_interrupted:contract_monthly', 'contract_failed:contract_monthly', 'contract_settled:contract_monthly']],
      ['npc_travel_and_same_month_death', ['contract_accepted:contract_monthly', 'activity_started:contract_monthly', 'activity_interrupted:contract_monthly', 'contract_failed:contract_monthly', 'contract_settled:contract_monthly']],
      ['expiry_without_route', ['contract_failed:contract_monthly', 'contract_settled:contract_monthly']],
      ['no_feasible_npc', []],
    ]);
    expect(322 + 6 + M3_MAX_ACTIVE_CONTRACTS * M3_MAX_MONTHLY_CONTRACT_EVENTS + 77
      + (M3_PUBLIC_COMMAND_EXECUTION_CAP - 1) * M3_MAX_PUBLIC_COMMAND_EVENTS).toBe(M3_ORDINARY_MONTH_ENVELOPE);

    fc.assert(fc.property(
      fc.array(fc.integer({ min: 0, max: monthlyContractBundles.length - 1 }), { maxLength: M3_MAX_ACTIVE_CONTRACTS }),
      fc.array(fc.integer({ min: 0, max: publicCommandBundles.length - 1 }), { maxLength: M3_PUBLIC_COMMAND_EXECUTION_CAP - 1 }),
      (contractChoices, commandChoices) => {
        const chosenMonthlyBundles = contractChoices.map((index) => monthlyContractBundles[index]!);
        const linkedContractEvents = chosenMonthlyBundles.reduce((sum, { events }) => sum + events.length, 0);
        const monthlyContractEvents = chosenMonthlyBundles.reduce((sum, { events }) => sum
          + events.filter((event) => event.budgetClass === 'contract_monthly').length, 0);
        const classifiedMonthlyEvents = chosenMonthlyBundles.flatMap(({ events }) => events)
          .filter((event) => event.budgetClass === 'contract_monthly').length;
        const publicEvents = commandChoices.reduce((sum, index) => sum + publicCommandBundles[index]!.events.length, 0);
        expect(linkedContractEvents).toBeLessThanOrEqual(M3_MAX_ACTIVE_CONTRACTS * M3_MAX_MONTHLY_CONTRACT_EVENTS);
        expect(monthlyContractEvents).toBe(classifiedMonthlyEvents);
        expect(monthlyContractEvents).toBeLessThanOrEqual(M3_MAX_ACTIVE_CONTRACTS * M3_MAX_MONTHLY_CONTRACT_EVENTS);
        expect(publicEvents).toBeLessThanOrEqual((M3_PUBLIC_COMMAND_EXECUTION_CAP - 1) * M3_MAX_PUBLIC_COMMAND_EVENTS);
        expect(322 + 6 + monthlyContractEvents + 77 + publicEvents).toBeLessThanOrEqual(M3_ORDINARY_MONTH_ENVELOPE);
      },
    ), { seed: 20261203, numRuns: 128, examples: [
      [[monthlyContractBundles.findIndex(({ id }) => id === 'bound_route_arrival')], []],
      [Array(48).fill(monthlyContractBundles.findIndex(({ id }) => id === 'bound_route_arrival')), Array(63).fill(0)],
      [Array(48).fill(0), Array(63).fill(0)],
    ] });

    expect(publicCommandBundles.map(({ id }) => id)).toEqual(expect.arrayContaining([
      'create_birth', 'set_focus', 'start_teaching', 'start_travel', 'create_contract', 'accept_contract',
      'accept_contract_at_target', 'generic_transfer', 'partial_linked_delivery', 'final_linked_delivery',
      'cancel_contract', 'cancel_contract_with_route', 'set_delegation', 'replace_delegation', 'revoke_delegation',
    ]));
  });

  it('derives NPC scan and potential delivery-receipt ceilings from approved capacities', () => {
    const maxNpcChecks = M3_MAX_ACTIVE_CONTRACTS * M3_MAX_LIVING_CHARACTERS;
    const maxOrdinaryReceipts = (M3_PUBLIC_COMMAND_EXECUTION_CAP - 1) + M3_MAX_ACTIVE_CONTRACTS;
    const maxLifetimeReceipts = M3_PUBLIC_COMMAND_EXECUTION_CAP + maxOrdinaryReceipts * MAX_MONTH_INDEX;

    expect(maxNpcChecks).toBe(3_072);
    expect(maxOrdinaryReceipts).toBe(111);
    expect(MAX_MONTH_INDEX).toBe(119_987);
    expect(maxLifetimeReceipts).toBe(13_318_621);

    fc.assert(fc.property(
      fc.integer({ min: 0, max: M3_MAX_ACTIVE_CONTRACTS }),
      fc.integer({ min: 0, max: M3_MAX_LIVING_CHARACTERS }),
      fc.integer({ min: 0, max: M3_PUBLIC_COMMAND_EXECUTION_CAP - 1 }),
      fc.integer({ min: 0, max: M3_MAX_ACTIVE_CONTRACTS }),
      (activeOffers, livingCandidates, publicReceipts, npcReceipts) => {
        expect(activeOffers * livingCandidates).toBeLessThanOrEqual(maxNpcChecks);
        expect(publicReceipts + npcReceipts).toBeLessThanOrEqual(maxOrdinaryReceipts);
      },
    ), { seed: 20261203, numRuns: 256, examples: [[48, 64, 63, 48]] });

    const monthZeroReceiptBoundEvents = Array.from({ length: M3_PUBLIC_COMMAND_EXECUTION_CAP }, (_, index) =>
      emission('public_command', 'public_command', `month-zero-receipt-${index}`));
    expect(checkBudget({ monthIndex: 0, historyComplete: true, emissions: monthZeroReceiptBoundEvents })).toEqual({ ok: true });

    const ordinaryReceiptBoundEvents = [
      emission('inherited_pipeline', 'monthly', 'advance-0'),
      ...Array.from({ length: 6 }, (_, index) =>
        emission('economy_monthly', 'monthly', 'advance-0', null, `settlement-${index}`)),
      ...Array.from({ length: M3_MAX_ACTIVE_CONTRACTS }, (_, index) =>
        emission('contract_monthly', 'monthly', 'advance-0', `npc-delivery-${index}`)),
      ...Array.from({ length: M3_PUBLIC_COMMAND_EXECUTION_CAP - 1 }, (_, index) =>
        emission('public_command', 'public_command', `public-delivery-${index}`)),
    ];
    expect(checkBudget({
      monthIndex: 1,
      historyComplete: true,
      activeContractIdsAtMonthEntry: Array.from({ length: M3_MAX_ACTIVE_CONTRACTS }, (_, index) => `npc-delivery-${index}`),
      emissions: ordinaryReceiptBoundEvents,
    })).toEqual({ ok: true });
  });

  it.each([
    ['inherited_pipeline', 323],
    ['politics_monthly', 78],
  ] as const)('rejects one event over the %s category boundary', (budgetClass, count) => {
    const rows = [
      emission('inherited_pipeline', 'monthly', 'advance-0'),
      ...Array.from({ length: 6 }, (_, index) => emission('economy_monthly', 'monthly', 'advance-0', null, `settlement-${index}`)),
      ...Array.from({ length: count }, () => emission(
        budgetClass,
        'monthly',
        'advance-0',
        null,
      )),
    ];
    expect(checkBudget({ monthIndex: 1, historyComplete: true, emissions: rows })).toEqual({
      ok: false,
      code: 'MONTH_EVENT_BUDGET_EXCEEDED',
    });
  });

  it('accepts the derived 240 contract and 315 public event ceilings at their parent limits', () => {
    const contractRows = Array.from({ length: 48 }, (_, contract) => Array.from({ length: 5 }, () => emission('contract_monthly', 'monthly', 'advance-0', `contract-${contract}`))).flat();
    const publicRows = Array.from({ length: 63 }, (_, command) => Array.from({ length: 5 }, () => emission('public_command', 'public_command', `command-${command}`))).flat();
    const summaries = Array.from({ length: 6 }, (_, index) => emission('economy_monthly', 'monthly', 'advance-0', null, `settlement-${index}`));
    expect(checkBudget({ monthIndex: 1, historyComplete: true, emissions: [emission('inherited_pipeline', 'monthly', 'advance-0'), ...summaries, ...contractRows] })).toEqual({ ok: true });
    expect(checkBudget({ monthIndex: 1, historyComplete: true, emissions: [emission('inherited_pipeline', 'monthly', 'advance-0'), ...summaries, ...publicRows] })).toEqual({ ok: true });
  });

  it('rejects an over-limit command or contract bundle even below the monthly total', () => {
    const commandOverflow = Array.from({ length: 6 }, () => emission('public_command', 'public_command', 'one-command'));
    const contractOverflow = [
      emission('inherited_pipeline', 'monthly', 'advance-0'),
      ...Array.from({ length: 6 }, (_, index) => emission('economy_monthly', 'monthly', 'advance-0', null, `settlement-${index}`)),
      ...Array.from({ length: 6 }, () => emission('contract_monthly', 'monthly', 'advance-0', 'one-contract')),
    ];
    expect(checkBudget({ monthIndex: 1, historyComplete: true, emissions: commandOverflow })).toEqual({ ok: false, code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED' });
    expect(checkBudget({ monthIndex: 1, historyComplete: true, emissions: contractOverflow })).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
  });

  it('rejects a 49th monthly active-contract producer even when each emits once', () => {
    const rows = [
      emission('inherited_pipeline', 'monthly', 'advance-0'),
      ...Array.from({ length: 6 }, (_, index) => emission('economy_monthly', 'monthly', 'advance-0', null, `settlement-${index}`)),
      ...Array.from({ length: 49 }, (_, index) => emission('contract_monthly', 'monthly', 'advance-0', `contract-${index}`)),
    ];
    expect(checkBudget({ monthIndex: 1, historyComplete: true, emissions: rows })).toEqual({
      ok: false,
      code: 'MONTH_EVENT_BUDGET_EXCEEDED',
    });
  });

  it('rejects 49 active contracts even when none emits in the current month', () => {
    expect(checkBudget({ monthIndex: 1, historyComplete: true, activeContractIdsAtMonthEntry: Array.from({ length: 49 }, (_, index) => `contract-${index}`), emissions: [] })).toEqual({
      ok: false,
      code: 'MONTH_EVENT_BUDGET_EXCEEDED',
    });
  });

  it('rejects more distinct monthly contract producers than contracts active at month entry', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 47 }),
      fc.integer({ min: 1, max: 48 }),
      (activeContractCount, extraContracts) => {
        const producerCount = Math.min(activeContractCount + extraContracts, 48);
        const activeContractIdsAtMonthEntry = Array.from({ length: activeContractCount }, (_, index) => `contract-${index}`);
        const emissions = [
          emission('inherited_pipeline', 'monthly', 'advance-0'),
          ...Array.from({ length: 6 }, (_, index) => emission('economy_monthly', 'monthly', 'advance-0', null, `settlement-${index}`)),
          ...Array.from({ length: producerCount }, (_, index) => emission('contract_monthly', 'monthly', 'advance-0', `contract-${index}`)),
        ];
        expect(checkBudget({ monthIndex: 1, historyComplete: true, activeContractIdsAtMonthEntry, emissions })).toEqual({
          ok: false,
          code: 'MONTH_EVENT_BUDGET_EXCEEDED',
        });
      },
    ), { seed: 20261203, numRuns: 100, examples: [[1, 1]] });
  });

  it('requires all monthly emissions in a month to share the one advance execution ID', () => {
    const rows = [
      emission('inherited_pipeline', 'monthly', 'advance-a'),
      emission('economy_monthly', 'monthly', 'advance-b'),
    ];
    expect(checkBudget({ monthIndex: 1, historyComplete: true, emissions: rows })).toEqual({
      ok: false,
      code: 'MONTH_EVENT_BUDGET_EXCEEDED',
    });
  });

  it('does not let a public command reuse the advance execution ID', () => {
    const rows = [
      emission('inherited_pipeline', 'monthly', 'advance-0'),
      emission('public_command', 'public_command', 'advance-0'),
    ];
    expect(checkBudget({ monthIndex: 1, historyComplete: true, emissions: rows })).toEqual({
      ok: false,
      code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED',
    });
  });

  it('allows exactly 64 event-producing command-month executions and rejects the next', () => {
    const rows = [
      emission('inherited_pipeline', 'monthly', 'advance-0'),
      ...Array.from({ length: 6 }, (_, index) => emission('economy_monthly', 'monthly', 'advance-0', null, `settlement-${index}`)),
      ...Array.from({ length: 63 }, (_, index) => emission('public_command', 'public_command', `command-${index}`)),
    ];
    expect(checkBudget({ monthIndex: 1, historyComplete: true, emissions: rows })).toEqual({ ok: true });
    expect(checkBudget({
      monthIndex: 1,
      historyComplete: true,
      emissions: [...rows, emission('public_command', 'public_command', 'command-63')],
    })).toEqual({ ok: false, code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED' });
  });

  it('charges month-zero initialization and public commands to the 576-event ceiling', () => {
    const rows = [
      ...Array.from({ length: 256 }, () => emission('initialization', 'initialization', null)),
      ...Array.from({ length: 64 }, (_, command) => Array.from({ length: 5 }, () => emission('public_command', 'public_command', `command-${command}`))).flat(),
    ];
    expect(checkBudget({ monthIndex: 0, historyComplete: true, emissions: rows })).toEqual({ ok: true });
    expect(checkBudget({ monthIndex: 0, historyComplete: true, emissions: [...rows, emission('initialization', 'initialization', null)] })).toMatchObject({ ok: false });
  });

  it('fails closed when the durable archive cannot prove the complete month', () => {
    expect(checkBudget({ monthIndex: 4, historyComplete: false, emissions: [] })).toMatchObject({ ok: false });
  });

  it('charges unclassified source-month history together with explicit migration events', () => {
    const migration = Array.from({ length: 33 }, () => emission('migration', 'migration', null));
    expect(checkBudget({
      monthIndex: 1,
      historyComplete: true,
      legacyEventCount: 97,
      emissions: migration,
    })).toEqual({ ok: true });
    expect(checkBudget({
      monthIndex: 1,
      historyComplete: true,
      legacyEventCount: 97,
      emissions: [...migration, emission('migration', 'migration', null)],
    })).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
  });

  it('allows classified M3 work after the migration marker in the same charged month', () => {
    const rows = [
      emission('migration', 'migration', null),
      emission('inherited_pipeline', 'monthly', 'advance-0'),
      ...Array.from({ length: 6 }, (_, index) => emission('economy_monthly', 'monthly', 'advance-0', null, `settlement-${index}`)),
      emission('public_command', 'public_command', 'command-1'),
    ];
    expect(checkBudget({ monthIndex: 4, historyComplete: true, legacyEventCount: 97, emissions: rows })).toEqual({ ok: true });
  });

  it('uses the migration allowance, not the fresh-world month-zero cap, for an M2 month-zero import', () => {
    const rows = [
      ...Array.from({ length: 4 }, () => emission('migration', 'migration', null)),
      ...Array.from({ length: 64 }, (_, i) => emission('public_command', 'public_command', `command-${i}`)),
    ];
    expect(checkBudget({ monthIndex: 0, historyComplete: true, legacyEventCount: 3, emissions: rows })).toEqual({ ok: true });
    expect(checkBudget({
      monthIndex: 0,
      historyComplete: true,
      legacyEventCount: 3,
      emissions: [emission('migration', 'migration', null), emission('initialization', 'initialization', null)],
    })).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
  });

  it('accepts the conservative month-zero migration envelope with 64 public executions', () => {
    const rows = [
      ...Array.from({ length: 33 }, () => emission('migration', 'migration', null)),
      ...Array.from({ length: 64 }, (_, command) => Array.from({ length: 5 }, () => emission('public_command', 'public_command', `command-${command}`))).flat(),
    ];
    expect(97 + rows.length).toBe(450);
    expect(450).toBeLessThan(576);
    expect(checkBudget({ monthIndex: 0, historyComplete: true, legacyEventCount: 97, emissions: rows })).toEqual({ ok: true });
    expect(checkBudget({
      monthIndex: 0,
      historyComplete: true,
      legacyEventCount: 97,
      emissions: [...rows, emission('public_command', 'public_command', 'command-64')],
    })).toEqual({ ok: false, code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED' });
  });

  it('checks modeled month-zero migration budgets against the fresh-world ceiling', () => {
    fc.assert(fc.property(
      fc.record({
        sourceEvents: fc.integer({ min: 0, max: 97 }),
        migrationEvents: fc.integer({ min: 1, max: 33 }),
        publicExecutions: fc.integer({ min: 0, max: 64 }),
        eventsPerExecution: fc.integer({ min: 1, max: 5 }),
      }),
      ({ sourceEvents, migrationEvents, publicExecutions, eventsPerExecution }) => {
        const rows = [
          ...Array.from({ length: migrationEvents }, () => emission('migration', 'migration', null)),
          ...Array.from({ length: publicExecutions }, (_, command) => Array.from(
            { length: eventsPerExecution },
            () => emission('public_command', 'public_command', `command-${command}`),
          )).flat(),
        ];
        const total = sourceEvents + rows.length;
        expect(total).toBeLessThanOrEqual(450);
        expect(total).toBeLessThan(576);
        expect(checkBudget({
          monthIndex: 0,
          historyComplete: true,
          legacyEventCount: sourceEvents,
          emissions: rows,
        })).toEqual({ ok: true });
      },
    ), { seed: 20261202, numRuns: 100 });
  });

  it('accepts the 445-event positive-month migration boundary with its reserved advance slot', () => {
    const rows = [
      ...Array.from({ length: 33 }, () => emission('migration', 'migration', null)),
      ...Array.from({ length: 63 }, (_, command) => Array.from({ length: 5 }, () => emission('public_command', 'public_command', `command-${command}`))).flat(),
    ];
    expect(97 + rows.length).toBe(445);
    expect(checkBudget({ monthIndex: 1, historyComplete: true, legacyEventCount: 97, emissions: rows })).toEqual({ ok: true });
  });

  it('rejects a generated 64th non-advance execution after a migrated month already contains its advance marker', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 97 }),
      fc.integer({ min: 1, max: 33 }),
      (legacyEventCount, migrationCount) => {
        const rows = [
          ...Array.from({ length: migrationCount }, () => emission('migration', 'migration', null)),
          ...Array.from({ length: 64 }, (_, index) => emission('public_command', 'public_command', `command-${index}`)),
        ];
        expect(checkBudget({ monthIndex: 1, historyComplete: true, legacyEventCount, emissions: rows })).toEqual({
          ok: false,
          code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED',
        });
      },
    ), { seed: 20261202, numRuns: 100, examples: [[1, 1]] });

    const counterexample = [
      emission('migration', 'migration', null),
      ...Array.from({ length: 64 }, (_, index) => emission('public_command', 'public_command', `command-${index}`)),
    ];
    expect(checkBudget({ monthIndex: 1, historyComplete: true, legacyEventCount: 1, emissions: counterexample })).toEqual({
      ok: false,
      code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED',
    });
  });

  it('reconciles a migrated month through the effective total and rejects the next event', () => {
    const rows = [
      ...Array.from({ length: 33 }, () => emission('migration', 'migration', null)),
      emission('inherited_pipeline', 'monthly', 'advance-0'),
      ...Array.from({ length: 321 }, () => emission('inherited_pipeline', 'monthly', 'advance-0')),
      ...Array.from({ length: 6 }, (_, index) => emission('economy_monthly', 'monthly', 'advance-0', null, `settlement-${index}`)),
      ...Array.from({ length: 48 }, (_, contract) => Array.from({ length: 5 }, () => emission('contract_monthly', 'monthly', 'advance-0', `contract-${contract}`))).flat(),
      ...Array.from({ length: 77 }, () => emission('politics_monthly', 'monthly', 'advance-0')),
      ...Array.from({ length: 45 }, (_, command) => Array.from({ length: 5 }, () => emission('public_command', 'public_command', `command-${command}`))).flat(),
    ];
    expect(rows).toHaveLength(903);
    expect(checkBudget({ monthIndex: 4, historyComplete: true, legacyEventCount: 97, emissions: rows })).toEqual({ ok: true });
    expect(checkBudget({
      monthIndex: 4,
      historyComplete: true,
      legacyEventCount: 97,
      emissions: [...rows, emission('public_command', 'public_command', 'command-45')],
    })).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
  });

  it('accepts generated valid migration-month legacy and post-migration counts', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 97 }),
      fc.integer({ min: 1, max: 33 }),
      fc.integer({ min: 0, max: 315 }),
      (legacyEventCount, migrationCount, publicCount) => {
        const rows = [
          ...Array.from({ length: migrationCount }, () => emission('migration', 'migration', null)),
          ...Array.from({ length: publicCount }, (_, i) => emission('public_command', 'public_command', `command-${Math.floor(i / 5)}`)),
        ];
        expect(checkBudget({ monthIndex: 4, historyComplete: true, legacyEventCount, emissions: rows })).toEqual({ ok: true });
      },
    ), { seed: 20261202, numRuns: 100 });
  });

  it('rejects migration sources over the accepted M2 month bound and a malformed row', () => {
    expect(checkBudget({
      monthIndex: 4,
      historyComplete: true,
      legacyEventCount: 98,
      emissions: [emission('migration', 'migration', null)],
    })).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(checkBudget({ monthIndex: 1, historyComplete: true, emissions: [null as unknown as M3BudgetEmission] })).toEqual({
      ok: false,
      code: 'MONTH_EVENT_BUDGET_EXCEEDED',
    });
    expect(checkBudget({ monthIndex: 1, historyComplete: true, emissions: null as unknown as M3BudgetEmission[] })).toEqual({
      ok: false,
      code: 'MONTH_EVENT_BUDGET_EXCEEDED',
    });
  });

  it('requires one distinct settlement summary per settlement on each advance', () => {
    const incomplete = [
      emission('inherited_pipeline', 'monthly', 'advance-0'),
      ...Array.from({ length: 6 }, (_, i) => emission('economy_monthly', 'monthly', 'advance-0', null, `settlement-${i === 5 ? 4 : i}`)),
    ];
    expect(checkBudget({ monthIndex: 1, historyComplete: true, emissions: incomplete })).toEqual({
      ok: false,
      code: 'MONTH_EVENT_BUDGET_EXCEEDED',
    });
  });

  it('rejects a seventh uniquely identified settlement summary and a missing settlement ID', () => {
    const sevenSummaries = [
      emission('inherited_pipeline', 'monthly', 'advance-0'),
      ...Array.from({ length: 7 }, (_, index) => emission('economy_monthly', 'monthly', 'advance-0', null, `settlement-${index}`)),
    ];
    const missingId = [
      emission('inherited_pipeline', 'monthly', 'advance-0'),
      ...Array.from({ length: 5 }, (_, index) => emission('economy_monthly', 'monthly', 'advance-0', null, `settlement-${index}`)),
      emission('economy_monthly', 'monthly', 'advance-0'),
    ];
    expect(checkBudget({ monthIndex: 1, historyComplete: true, emissions: sevenSummaries })).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(checkBudget({ monthIndex: 1, historyComplete: true, emissions: missingId })).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
  });

  it('rejects an advance with only five distinct settlement summaries', () => {
    const rows = [
      emission('inherited_pipeline', 'monthly', 'advance-0'),
      ...Array.from({ length: 5 }, (_, index) => emission('economy_monthly', 'monthly', 'advance-0', null, `settlement-${index}`)),
    ];
    expect(checkBudget({ monthIndex: 1, historyComplete: true, emissions: rows })).toEqual({
      ok: false,
      code: 'MONTH_EVENT_BUDGET_EXCEEDED',
    });
  });

  it('rejects more than 48 distinct contract producers even when active count is 48', () => {
    const rows = Array.from({ length: 49 }, (_, i) => emission('contract_monthly', 'monthly', 'advance-0', `contract-${i}`));
    expect(checkBudget({ monthIndex: 1, historyComplete: true, activeContractIdsAtMonthEntry: Array.from({ length: 48 }, (_, index) => `contract-${index}`), emissions: rows })).toEqual({
      ok: false,
      code: 'MONTH_EVENT_BUDGET_EXCEEDED',
    });
  });

  it('rejects malformed runtime class and source values', () => {
    expect(checkBudget({
      monthIndex: 1,
      historyComplete: true,
      emissions: [emission('unknown' as M3BudgetEmission['budgetClass'], 'monthly', 'advance-0')],
    })).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(checkBudget({
      monthIndex: 1,
      historyComplete: true,
      emissions: [emission('inherited_pipeline', 'unknown' as M3BudgetEmission['source'], 'advance-0')],
    })).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
  });

  it('uses the same incomplete-history precedence for event and ledger checks', () => {
    expect(checkBudget({ monthIndex: -1, historyComplete: false, emissions: [] })).toEqual({ ok: false, code: 'BUDGET_HISTORY_INCOMPLETE' });
    expect(checkM3LedgerMonthBudget(-1, 0, false)).toEqual({ ok: false, code: 'BUDGET_HISTORY_INCOMPLETE' });
    expect(checkM3LedgerDetailSuffixBudget(-1, 0, false)).toEqual({ ok: false, code: 'BUDGET_HISTORY_INCOMPLETE' });
  });

  it('prioritizes command allowance rejection when total and execution limits both fail', () => {
    const rows = Array.from({ length: 201 }, (_, command) => Array.from({ length: 5 }, () => emission('public_command', 'public_command', `command-${command}`))).flat();
    expect(checkBudget({ monthIndex: 1, historyComplete: true, emissions: rows })).toEqual({
      ok: false,
      code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED',
    });
  });

  it.each([[0, 256, true], [0, 257, false], [1, 468, true], [1, 469, false]] as const)(
    'enforces month %i ledger boundary at %i entries',
    (monthIndex, count, accepted) => {
      expect(checkM3LedgerMonthBudget(monthIndex, count, true)).toEqual(accepted
        ? { ok: true }
        : { ok: false, code: 'LEDGER_MONTH_BUDGET_EXCEEDED' });
    },
  );

  it.each([[0, 256, true], [0, 257, false], [1, 724, true], [1, 725, false], [2, 936, true], [2, 937, false], [3, 936, true]] as const)(
    'enforces month-%i compacted ledger suffix boundary at %i entries', (monthIndex, count, accepted) => {
    expect(checkM3LedgerDetailSuffixBudget(monthIndex, count, true)).toEqual(accepted
      ? { ok: true }
      : { ok: false, code: 'LEDGER_MONTH_BUDGET_EXCEEDED' });
  });

  it('rejects ledger suffix validation when its archive range is incomplete', () => {
    expect(checkM3LedgerDetailSuffixBudget(2, 10, false)).toEqual({ ok: false, code: 'BUDGET_HISTORY_INCOMPLETE' });
  });

  it('fails closed for incomplete monthly ledger history', () => {
    expect(checkM3LedgerMonthBudget(1, 0, false)).toEqual({ ok: false, code: 'BUDGET_HISTORY_INCOMPLETE' });
  });

  it('rejects non-boolean completeness results on both ledger guards', () => {
    expect(checkM3LedgerMonthBudget(1, 0, 'false' as unknown as boolean)).toEqual({ ok: false, code: 'BUDGET_HISTORY_INCOMPLETE' });
    expect(checkM3LedgerDetailSuffixBudget(1, 0, 'false' as unknown as boolean)).toEqual({ ok: false, code: 'BUDGET_HISTORY_INCOMPLETE' });
  });

  it('generates exact and one-over monthly ledger boundaries', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 256 }), (count) => {
      expect(checkM3LedgerMonthBudget(0, count, true)).toEqual({ ok: true });
      expect(checkM3LedgerMonthBudget(0, 257, true)).toEqual({ ok: false, code: 'LEDGER_MONTH_BUDGET_EXCEEDED' });
    }), { seed: 20261202, numRuns: 100 });
    fc.assert(fc.property(fc.integer({ min: 0, max: 468 }), (count) => {
      expect(checkM3LedgerMonthBudget(1, count, true)).toEqual({ ok: true });
      expect(checkM3LedgerMonthBudget(1, 469, true)).toEqual({ ok: false, code: 'LEDGER_MONTH_BUDGET_EXCEEDED' });
    }), { seed: 20261202, numRuns: 100 });
  });

  it('generates exact and one-over compacted suffix boundaries by month', () => {
    fc.assert(fc.property(
      fc.oneof(
        fc.integer({ min: 0, max: 256 }).map((count) => [0, 256, count] as const),
        fc.integer({ min: 0, max: 724 }).map((count) => [1, 724, count] as const),
        fc.integer({ min: 0, max: 936 }).map((count) => [2, 936, count] as const),
        fc.integer({ min: 0, max: 936 }).map((count) => [3, 936, count] as const),
      ),
      ([monthIndex, cap, count]) => {
        expect(checkM3LedgerDetailSuffixBudget(monthIndex, count, true)).toEqual({ ok: true });
        expect(checkM3LedgerDetailSuffixBudget(monthIndex, cap + 1, true)).toEqual({ ok: false, code: 'LEDGER_MONTH_BUDGET_EXCEEDED' });
      },
    ), { seed: 20261202, numRuns: 100 });
  });

  it('keeps month-zero initialization and command overages independently attributable', () => {
    const tooManyInitializations = Array.from({ length: 257 }, () => emission('initialization', 'initialization', null));
    const tooManyCommands = Array.from({ length: 65 }, (_, index) => emission('public_command', 'public_command', `command-${index}`));
    expect(checkBudget({ monthIndex: 0, historyComplete: true, emissions: tooManyInitializations })).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(checkBudget({ monthIndex: 0, historyComplete: true, emissions: tooManyCommands })).toEqual({ ok: false, code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED' });
  });

  it('rejects malformed monthly rows and missing contract attribution', () => {
    const cases = [
      [0, emission('inherited_pipeline', 'monthly', 'advance-0')],
      [1, emission('inherited_pipeline', 'monthly', null)],
      [1, emission('initialization', 'monthly', 'advance-0')],
      [1, emission('initialization', 'initialization', null)],
      [0, emission('inherited_pipeline', 'initialization', null)],
      [0, emission('initialization', 'initialization', 'init-command')],
      [1, emission('public_command', 'public_command', null)],
      [1, emission('public_command', 'monthly', 'advance-0')],
      [1, emission('contract_monthly', 'monthly', 'advance-0', null)],
      [1, emission('migration', 'migration', 'migration-command')],
    ] as const;
    for (const [monthIndex, row] of cases) {
      expect(checkBudget({ monthIndex, historyComplete: true, emissions: [row] })).toEqual({
        ok: false,
        code: 'MONTH_EVENT_BUDGET_EXCEEDED',
      });
    }
    expect(checkBudget({ monthIndex: -1, historyComplete: true, emissions: [] })).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(checkM3LedgerMonthBudget(1, -1, true)).toEqual({ ok: false, code: 'LEDGER_MONTH_BUDGET_EXCEEDED' });
    expect(checkM3LedgerDetailSuffixBudget(1, -1, true)).toEqual({ ok: false, code: 'LEDGER_MONTH_BUDGET_EXCEEDED' });
    expect(checkM3LedgerMonthBudget(1.5, 1, true)).toEqual({ ok: false, code: 'LEDGER_MONTH_BUDGET_EXCEEDED' });
    expect(checkM3LedgerDetailSuffixBudget(1.5, 1, true)).toEqual({ ok: false, code: 'LEDGER_MONTH_BUDGET_EXCEEDED' });
    expect(checkM3LedgerMonthBudget(1, 1.5, true)).toEqual({ ok: false, code: 'LEDGER_MONTH_BUDGET_EXCEEDED' });
    expect(checkBudget({ monthIndex: 1, historyComplete: true, legacyEventCount: 1.5, emissions: [] })).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(checkBudget({ monthIndex: 1, historyComplete: true, activeContractIdsAtMonthEntry: [''], emissions: [] })).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(checkBudget({ monthIndex: 1.5, historyComplete: true, emissions: [] })).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
  });

  it('rejects generated malformed or over-cap emission batches', () => {
    fc.assert(fc.property(
      fc.record({
        violation: fc.constantFrom('pipeline', 'publicBundle', 'contractBundle', 'activeContracts', 'commandExecutions', 'migrationCount'),
        excess: fc.integer({ min: 1, max: 4 }),
      }),
      ({ violation, excess }) => {
        const summaries = [
          emission('inherited_pipeline', 'monthly', 'advance-0'),
          ...Array.from({ length: 6 }, (_, index) => emission('economy_monthly', 'monthly', 'advance-0', null, `settlement-${index}`)),
        ];
        const rows = violation === 'pipeline'
          ? [...summaries, ...Array.from({ length: 322 + excess }, () => emission('inherited_pipeline', 'monthly', 'advance-0'))]
          : violation === 'publicBundle'
            ? Array.from({ length: 5 + excess }, () => emission('public_command', 'public_command', 'command'))
            : violation === 'contractBundle'
              ? [...summaries, ...Array.from({ length: 5 + excess }, () => emission('contract_monthly', 'monthly', 'advance-0', 'contract'))]
              : violation === 'activeContracts'
                ? []
                : violation === 'commandExecutions'
                  ? Array.from({ length: 64 + excess }, (_, index) => emission('public_command', 'public_command', `command-${index}`))
                  : Array.from({ length: 33 + excess }, () => emission('migration', 'migration', null));
        const activeContractIdsAtMonthEntry = violation === 'activeContracts'
          ? Array.from({ length: 48 + excess }, (_, index) => `contract-${index}`)
          : undefined;
        expect(checkBudget({
          monthIndex: 1,
          historyComplete: true,
          activeContractIdsAtMonthEntry,
          legacyEventCount: violation === 'migrationCount' ? 97 : 0,
          emissions: rows,
        })).toMatchObject({ ok: false });
      },
    ), { seed: 20261202, numRuns: 100 });
  });
});
