import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { formatSequenceId } from '../../../src/simulation/core/ids';
import { m3ArchiveEventSchema } from '../../../src/simulation/core/types';
import {
  compactEconomyLedger,
  settleEconomyMonth,
} from '../../../src/simulation/economy/index';
import type {
  EconomySettlementSummary,
  EconomyState,
  MonthlySettlementContent,
} from '../../../src/simulation/economy/index';
import {
  FOOD,
  MATERIALS,
  CURRENCY,
  addFoodLedgerEntries,
  createEconomyFixture,
  pinnedMonthlyContent,
  setSettlementBalance,
  settlementAccountOf,
  settlementId,
  totalBalance,
} from './fixtures';

function settle(
  state: EconomyState,
  monthIndex: number,
  content: MonthlySettlementContent[] = pinnedMonthlyContent(),
): ReturnType<typeof settleEconomyMonth> {
  return settleEconomyMonth({
    state,
    monthIndex,
    settlements: content,
    commandExecutionId: `command_advance_m${monthIndex}`,
    historyComplete: true,
  });
}

function summaryFor(summaries: readonly EconomySettlementSummary[], settlementIndex: number): EconomySettlementSummary {
  const summary = summaries.find((candidate) => candidate.settlementId === settlementId(settlementIndex));
  if (!summary) throw new Error(`Missing summary for settlement ${settlementIndex}`);
  return summary;
}

function foodRow(summary: EconomySettlementSummary) {
  const row = summary.resources.find((candidate) => candidate.resourceId === FOOD);
  if (!row) throw new Error('Missing food row');
  return row;
}

function reconcile(state: EconomyState): void {
  const ledgerNet = new Map<string, number>();
  for (const entry of state.ledger) {
    ledgerNet.set(entry.accountId, (ledgerNet.get(entry.accountId) ?? 0) + entry.delta);
  }
  for (const account of state.accounts) {
    expect(account.balance).toBe((state.ledgerCheckpoint.balancesByAccountId[account.accountId] ?? 0)
      + (ledgerNet.get(account.accountId) ?? 0));
  }
}

describe('M3 economy monthly settlement', () => {
  it('matches the S6 food-shortage fixture exactly through month 7', () => {
    let state = createEconomyFixture();
    const expectedFood = [15, 12, 9, 6, 3, 0, 0];

    for (let monthIndex = 1; monthIndex <= 7; monthIndex += 1) {
      const result = settle(state, monthIndex);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      state = result.state;

      expect(settlementAccountOf(state, 5, FOOD).balance).toBe(expectedFood[monthIndex - 1]);
      const row = foodRow(summaryFor(result.summaries, 5));
      expect(row).toEqual({
        resourceId: FOOD,
        produced: 3,
        requested: 6,
        consumed: monthIndex === 7 ? 3 : 6,
        shortfall: monthIndex === 7 ? 3 : 0,
        balanceAfter: expectedFood[monthIndex - 1],
      });
      expect(totalBalance(state, FOOD)).toBeGreaterThanOrEqual(0);
      expect(totalBalance(state, MATERIALS)).toBeGreaterThanOrEqual(0);
      expect(totalBalance(state, CURRENCY)).toBe(144);
      reconcile(state);
    }
    expect(state.ledgerSequence).toBeGreaterThan(0);
  });

  it('produces before consuming, orders settlements and resources stably and reconciles every summary', () => {
    const state = createEconomyFixture();
    const before = structuredClone(state);
    const result = settle(state, 1);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(state).toEqual(before);

    expect(result.summaries.map((summary) => summary.settlementId)).toEqual(
      [...result.summaries.map((summary) => summary.settlementId)].sort(),
    );
    for (const summary of result.summaries) {
      expect(summary.resources.map((row) => row.resourceId)).toEqual([CURRENCY, FOOD, MATERIALS]);
      for (const row of summary.resources) {
        expect(row.consumed).toBeLessThanOrEqual(row.requested);
        expect(row.shortfall).toBe(row.requested - row.consumed);
        expect(row.balanceAfter).toBeGreaterThanOrEqual(0);
      }
    }

    const s1FoodLedger = result.state.ledger.filter((entry) =>
      entry.accountId === settlementAccountOf(result.state, 0, FOOD).accountId);
    expect(s1FoodLedger.map((entry) => [entry.delta, entry.reason])).toEqual([
      [14, 'production'],
      [-7, 'consumption'],
    ]);
    const currencyEntries = result.state.ledger.filter((entry) => entry.resourceId === CURRENCY);
    expect(currencyEntries).toEqual([]);

    for (const [index, summary] of result.summaries.entries()) {
      expect(() => m3ArchiveEventSchema.parse({
        eventFormatVersion: 3,
        id: formatSequenceId('evt', index + 1),
        monthIndex: 1,
        sequence: index + 1,
        participants: [{ kind: 'settlement', id: summary.settlementId }],
        causalRefs: [],
        visibility: 'objective',
        budgetClass: 'economy_monthly',
        commandExecutionId: 'command_advance_m1',
        type: 'settlement_month_settled',
        payload: summary,
      })).not.toThrow();
    }
    reconcile(result.state);
  });

  it('is deterministic under content and resource reordering', () => {
    fc.assert(fc.property(
      fc.uniqueArray(fc.integer({ min: 0, max: 5 }), { minLength: 6, maxLength: 6 }),
      fc.uniqueArray(fc.integer({ min: 0, max: 2 }), { minLength: 3, maxLength: 3 }),
      (settlementOrder, resourceOrder) => {
        const content = pinnedMonthlyContent();
        const reordered = settlementOrder.map((index) => {
          const settlement = content[index]!;
          return {
            settlementId: settlement.settlementId,
            resources: resourceOrder.map((resourceIndex) => settlement.resources[resourceIndex]!),
          };
        });
        const state = createEconomyFixture();
        const orderedResult = settle(state, 1);
        const shuffledResult = settle(createEconomyFixture(), 1, reordered);
        expect(shuffledResult.ok).toBe(true);
        expect(orderedResult.ok).toBe(true);
        if (!orderedResult.ok || !shuffledResult.ok) return;
        expect(shuffledResult.state).toEqual(orderedResult.state);
        expect(shuffledResult.summaries).toEqual(orderedResult.summaries);
      },
    ), { seed: 20261203, numRuns: 30 });
  });

  it('rejects invalid content, currency production, overflow and month zero atomically', () => {
    const state = createEconomyFixture();
    const before = structuredClone(state);
    const content = pinnedMonthlyContent();

    expect(settle(state, 1, content.slice(0, 5))).toEqual({ ok: false, code: 'INVALID_SETTLEMENT_CONTENT' });
    expect(settle(state, 1, [...content, content[0]!])).toEqual({ ok: false, code: 'INVALID_SETTLEMENT_CONTENT' });
    expect(settle(state, 1, content.map((settlement, index) => index === 0
      ? { ...settlement, resources: settlement.resources.slice(0, 2) }
      : settlement))).toEqual({ ok: false, code: 'INVALID_SETTLEMENT_CONTENT' });

    const duplicateResource = content.map((settlement, index) => index === 0
      ? { ...settlement, resources: [settlement.resources[0]!, settlement.resources[0]!, settlement.resources[1]!] }
      : settlement);
    expect(settle(state, 1, duplicateResource)).toEqual({ ok: false, code: 'INVALID_SETTLEMENT_CONTENT' });

    const currencyMint = content.map((settlement, index) => index === 0
      ? {
          ...settlement,
          resources: settlement.resources.map((resource) => resource.resourceId === CURRENCY
            ? { ...resource, productionPerMonth: 1 }
            : resource),
        }
      : settlement);
    expect(settle(state, 1, currencyMint)).toEqual({ ok: false, code: 'CURRENCY_PRODUCTION_NOT_ALLOWED' });

    const currencyBurn = content.map((settlement, index) => index === 0
      ? {
          ...settlement,
          resources: settlement.resources.map((resource) => resource.resourceId === CURRENCY
            ? { ...resource, consumptionPerMonth: 1 }
            : resource),
        }
      : settlement);
    expect(settle(state, 1, currencyBurn)).toEqual({ ok: false, code: 'CURRENCY_PRODUCTION_NOT_ALLOWED' });

    expect(settle(state, 0)).toEqual({ ok: false, code: 'INVALID_MONTH' });
    expect(settle(state, 119_988)).toEqual({ ok: false, code: 'INVALID_MONTH' });
    expect(state).toEqual(before);

    const overflowState = createEconomyFixture();
    setSettlementBalance(overflowState, 0, FOOD, 1_000_000_000);
    const overflowBefore = structuredClone(overflowState);
    expect(settle(overflowState, 1)).toEqual({ ok: false, code: 'ACCOUNT_OVERFLOW' });
    expect(overflowState).toEqual(overflowBefore);
  });

  it('accepts exactly 468 monthly entries and rejects the 469th settlement entry', () => {
    const exact = createEconomyFixture();
    addFoodLedgerEntries(exact, 1, 444);
    const exactResult = settle(exact, 1);
    expect(exactResult.ok).toBe(true);
    if (exactResult.ok) {
      expect(exactResult.state.ledger.filter((entry) => entry.monthIndex === 1)).toHaveLength(468);
    }

    const over = createEconomyFixture();
    addFoodLedgerEntries(over, 1, 445);
    const before = structuredClone(over);
    expect(settle(over, 1)).toEqual({ ok: false, code: 'LEDGER_MONTH_BUDGET_EXCEEDED' });
    expect(over).toEqual(before);
  });

  it('compacts month M-2 into the checkpoint and keeps the bounded two-month suffix', () => {
    let state = createEconomyFixture();
    expect(state.ledgerCheckpoint.throughMonthIndex).toBeNull();

    const first = settle(state, 1);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    state = first.state;
    expect(state.ledgerCheckpoint.throughMonthIndex).toBeNull();

    const second = settle(state, 2);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    state = second.state;
    expect(state.ledgerCheckpoint.throughMonthIndex).toBe(0);

    const third = settle(state, 3);
    expect(third.ok).toBe(true);
    if (!third.ok) return;
    state = third.state;
    expect(state.ledgerCheckpoint.throughMonthIndex).toBe(1);
    expect(new Set(state.ledger.map((entry) => entry.monthIndex))).toEqual(new Set([2, 3]));
    expect(state.ledger.length).toBeLessThanOrEqual(936);
    expect(state.ledgerSequence).toBe(state.ledgerCheckpoint.throughSequence + state.ledger.length);
    reconcile(state);

    const repeated = compactEconomyLedger({ state, currentMonthIndex: 3, historyComplete: true });
    expect(repeated.ok).toBe(true);
    if (repeated.ok) expect(repeated.state).toEqual(state);
  });

  it('rejects compaction with incomplete history and an over-cap month', () => {
    const state = createEconomyFixture();
    addFoodLedgerEntries(state, 1, 469);
    expect(compactEconomyLedger({ state, currentMonthIndex: 2, historyComplete: false }))
      .toEqual({ ok: false, code: 'BUDGET_HISTORY_INCOMPLETE' });
    expect(compactEconomyLedger({ state, currentMonthIndex: 2, historyComplete: true }))
      .toEqual({ ok: false, code: 'LEDGER_MONTH_BUDGET_EXCEEDED' });
  });
});
