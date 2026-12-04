import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { applyEconomyOperations } from '../../../src/simulation/economy/index';
import type { EconomyOperation, EconomyState } from '../../../src/simulation/economy/index';
import {
  CURRENCY,
  FOOD,
  MATERIALS,
  accountOf,
  addFoodLedgerEntries,
  createEconomyFixture,
  escrowAccountId,
  setSettlementBalance,
  settlementAccountId,
  settlementAccountOf,
  totalBalance,
} from './fixtures';

const MAX_AMOUNT = 1_000_000_000;

function transfer(
  state: EconomyState,
  sourceAccountId: string,
  destinationAccountId: string,
  resourceId: typeof FOOD,
  quantity: number,
  monthIndex = 1,
): ReturnType<typeof applyEconomyOperations> {
  return applyEconomyOperations({
    state,
    monthIndex,
    historyComplete: true,
    operations: [{
      kind: 'transfer_resources',
      sourceAccountId,
      destinationAccountId,
      resourceId,
      quantity,
      commandExecutionId: 'command_transfer_1',
    }],
  });
}

describe('M3 economy operations', () => {
  it('moves exactly the requested stock or rejects insufficient stock without touching the input', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 5_000 }),
      fc.integer({ min: 0, max: 5_000 }),
      fc.integer({ min: 1, max: 6_000 }),
      (sourceBalance, destinationBalance, quantity) => {
        const state = createEconomyFixture();
        setSettlementBalance(state, 0, FOOD, sourceBalance);
        setSettlementBalance(state, 1, FOOD, destinationBalance);
        const sourceId = settlementAccountId(0, FOOD);
        const destinationId = settlementAccountId(1, FOOD);
        const before = structuredClone(state);

        const result = transfer(state, sourceId, destinationId, FOOD, quantity);

        if (quantity > sourceBalance) {
          expect(result).toEqual({ ok: false, code: 'INSUFFICIENT_RESOURCES' });
          expect(state).toEqual(before);
          return;
        }
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(accountOf(result.state, sourceId).balance).toBe(sourceBalance - quantity);
        expect(accountOf(result.state, destinationId).balance).toBe(destinationBalance + quantity);
        expect(totalBalance(result.state, FOOD)).toBe(totalBalance(state, FOOD));
        expect(result.state.ledger).toHaveLength(2);
        expect(result.state.ledger.map((entry) => [entry.accountId, entry.delta, entry.reason])).toEqual([
          [sourceId, -quantity, 'public_transfer'],
          [destinationId, quantity, 'public_transfer'],
        ]);
        expect(result.transfers).toEqual([{
          kind: 'transfer_resources',
          sourceAccountId: sourceId,
          destinationAccountId: destinationId,
          resourceId: FOOD,
          requested: quantity,
          transferred: quantity,
          shortfall: 0,
          contractId: null,
        }]);
        expect(state).toEqual(before);
      },
    ), { seed: 20261203, numRuns: 100 });
  });

  it('accepts the amount ceiling and rejects zero, one-over and balance overflow atomically', () => {
    const state = createEconomyFixture();
    setSettlementBalance(state, 0, FOOD, MAX_AMOUNT);
    setSettlementBalance(state, 1, FOOD, 0);
    const sourceId = settlementAccountId(0, FOOD);
    const destinationId = settlementAccountId(1, FOOD);

    expect(transfer(state, sourceId, destinationId, FOOD, MAX_AMOUNT)).toMatchObject({ ok: true });
    expect(transfer(state, sourceId, destinationId, FOOD, 0)).toEqual({ ok: false, code: 'INVALID_AMOUNT' });
    expect(transfer(state, sourceId, destinationId, FOOD, MAX_AMOUNT + 1)).toEqual({ ok: false, code: 'INVALID_AMOUNT' });
    expect(transfer(state, sourceId, destinationId, FOOD, 1.5)).toEqual({ ok: false, code: 'INVALID_AMOUNT' });

    const overflowState = createEconomyFixture();
    setSettlementBalance(overflowState, 0, FOOD, MAX_AMOUNT);
    setSettlementBalance(overflowState, 1, FOOD, 1);
    const before = structuredClone(overflowState);
    expect(transfer(overflowState, sourceId, destinationId, FOOD, MAX_AMOUNT))
      .toEqual({ ok: false, code: 'ACCOUNT_OVERFLOW' });
    expect(overflowState).toEqual(before);
  });

  it('rejects missing, wrong-kind, same-account and wrong-resource public endpoints atomically', () => {
    const state = createEconomyFixture();
    const sourceId = settlementAccountId(0, FOOD);
    const destinationId = settlementAccountId(1, FOOD);
    const before = structuredClone(state);

    expect(transfer(state, sourceId, 'account_missing', FOOD, 1)).toEqual({ ok: false, code: 'UNKNOWN_ACCOUNT' });
    expect(transfer(state, sourceId, sourceId, FOOD, 1)).toEqual({ ok: false, code: 'SAME_ACCOUNT' });

    const wrongResourceState = createEconomyFixture();
    setSettlementBalance(wrongResourceState, 1, MATERIALS, 10);
    expect(transfer(
      wrongResourceState,
      sourceId,
      settlementAccountId(1, MATERIALS),
      FOOD,
      1,
    )).toEqual({ ok: false, code: 'RESOURCE_MISMATCH' });

    const escrowState = createEconomyFixture();
    const deposit = applyEconomyOperations({
      state: escrowState,
      monthIndex: 1,
      historyComplete: true,
      operations: [{
        kind: 'escrow_deposit',
        contractId: 'contract_escrow_a',
        resourceId: FOOD,
        sourceAccountId: sourceId,
        amount: 5,
        commandExecutionId: 'command_contract_1',
      }],
    });
    expect(deposit.ok).toBe(true);
    if (!deposit.ok) return;
    const escrowId = escrowAccountId('contract_escrow_a', FOOD);
    expect(accountOf(deposit.state, escrowId).balance).toBe(5);
    expect(transfer(deposit.state, escrowId, destinationId, FOOD, 1)).toEqual({ ok: false, code: 'INVALID_ACCOUNT' });
    expect(transfer(deposit.state, destinationId, escrowId, FOOD, 1)).toEqual({ ok: false, code: 'INVALID_ACCOUNT' });
    expect(state).toEqual(before);

    const duplicateState = createEconomyFixture();
    duplicateState.accounts.push({ ...duplicateState.accounts[0]! });
    expect(transfer(duplicateState, sourceId, destinationId, FOOD, 1)).toEqual({ ok: false, code: 'INVALID_STATE' });

    const missingState = createEconomyFixture();
    missingState.accounts = missingState.accounts.filter((account) => account.accountId !== destinationId);
    expect(transfer(missingState, sourceId, destinationId, FOOD, 1)).toEqual({ ok: false, code: 'INVALID_STATE' });
  });

  it('delivers up to available stock and records the exact shortfall', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 2_000 }),
      fc.integer({ min: 1, max: 2_000 }),
      fc.integer({ min: 1, max: 2_000 }),
      (available, requested, extraRemaining) => {
        const state = createEconomyFixture();
        setSettlementBalance(state, 0, FOOD, available);
        setSettlementBalance(state, 1, FOOD, 0);
        const sourceId = settlementAccountId(0, FOOD);
        const destinationId = settlementAccountId(1, FOOD);
        const before = structuredClone(state);

        const result = applyEconomyOperations({
          state,
          monthIndex: 1,
          historyComplete: true,
          operations: [{
            kind: 'contract_delivery',
            contractId: 'contract_delivery_a',
            sourceAccountId: sourceId,
            destinationAccountId: destinationId,
            contractDestinationAccountId: destinationId,
            resourceId: FOOD,
            requested,
            remainingQuantity: requested + extraRemaining,
            commandExecutionId: 'command_delivery_1',
          }],
        });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const transferred = Math.min(available, requested);
        const shortfall = requested - transferred;
        expect(accountOf(result.state, sourceId).balance).toBe(available - transferred);
        expect(accountOf(result.state, destinationId).balance).toBe(transferred);
        expect(result.transfers).toEqual([{
          kind: 'contract_delivery',
          sourceAccountId: sourceId,
          destinationAccountId: destinationId,
          resourceId: FOOD,
          requested,
          transferred,
          shortfall,
          contractId: 'contract_delivery_a',
        }]);
        expect(result.state.ledger).toHaveLength(transferred > 0 ? 2 : 0);
        for (const entry of result.state.ledger) {
          expect(entry.reason).toBe('contract_delivery');
          expect(entry.contractId).toBe('contract_delivery_a');
        }
        expect(state).toEqual(before);
      },
    ), { seed: 20261203, numRuns: 100 });
  });

  it('rejects delivery above the remaining objective quantity or to another destination', () => {
    const state = createEconomyFixture();
    setSettlementBalance(state, 0, FOOD, 100);
    const sourceId = settlementAccountId(0, FOOD);
    const destinationId = settlementAccountId(1, FOOD);
    const before = structuredClone(state);

    const aboveRemaining = applyEconomyOperations({
      state,
      monthIndex: 1,
      historyComplete: true,
      operations: [{
        kind: 'contract_delivery',
        contractId: 'contract_delivery_a',
        sourceAccountId: sourceId,
        destinationAccountId: destinationId,
        contractDestinationAccountId: destinationId,
        resourceId: FOOD,
        requested: 11,
        remainingQuantity: 10,
        commandExecutionId: 'command_delivery_1',
      }],
    });
    expect(aboveRemaining).toEqual({ ok: false, code: 'DELIVERY_EXCEEDS_REMAINING' });
    expect(state).toEqual(before);

    const wrongDestination = applyEconomyOperations({
      state,
      monthIndex: 1,
      historyComplete: true,
      operations: [{
        kind: 'contract_delivery',
        contractId: 'contract_delivery_a',
        sourceAccountId: sourceId,
        destinationAccountId: destinationId,
        contractDestinationAccountId: settlementAccountId(2, FOOD),
        resourceId: FOOD,
        requested: 5,
        remainingQuantity: 10,
        commandExecutionId: 'command_delivery_1',
      }],
    });
    expect(wrongDestination).toEqual({ ok: false, code: 'DELIVERY_DESTINATION_MISMATCH' });
    expect(state).toEqual(before);
  });

  it('conserves currency across deposit, payment and refund and removes the terminal escrow', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 24 }),
      fc.constantFrom('escrow_payment' as const, 'escrow_refund' as const),
      (amount, terminalKind) => {
        const state = createEconomyFixture();
        const sourceId = settlementAccountId(0, CURRENCY);
        const destinationId = settlementAccountId(1, CURRENCY);
        const escrowId = escrowAccountId('contract_currency_a', CURRENCY);
        const before = structuredClone(state);
        expect(totalBalance(state, CURRENCY)).toBe(144);

        const deposit = applyEconomyOperations({
          state,
          monthIndex: 1,
          historyComplete: true,
          operations: [{
            kind: 'escrow_deposit',
            contractId: 'contract_currency_a',
            resourceId: CURRENCY,
            sourceAccountId: sourceId,
            amount,
            commandExecutionId: 'command_contract_1',
          }],
        });
        expect(deposit.ok).toBe(true);
        if (!deposit.ok) return;
        expect(accountOf(deposit.state, escrowId).balance).toBe(amount);
        expect(accountOf(deposit.state, sourceId).balance).toBe(24 - amount);
        expect(totalBalance(deposit.state, CURRENCY)).toBe(144);
        expect(deposit.state.ledger).toHaveLength(2);
        expect(deposit.state.ledger.map((entry) => [entry.accountId, entry.delta, entry.reason])).toEqual([
          [sourceId, -amount, 'escrow_deposit'],
          [escrowId, amount, 'escrow_deposit'],
        ]);

        const terminal = applyEconomyOperations({
          state: deposit.state,
          monthIndex: 1,
          historyComplete: true,
          operations: [{
            kind: terminalKind,
            contractId: 'contract_currency_a',
            resourceId: CURRENCY,
            destinationAccountId: destinationId,
            commandExecutionId: 'command_contract_1',
          }],
        });
        expect(terminal.ok).toBe(true);
        if (!terminal.ok) return;
        expect(terminal.state.accounts.some((account) => account.accountId === escrowId)).toBe(false);
        expect(accountOf(terminal.state, destinationId).balance).toBe(24 + amount);
        expect(totalBalance(terminal.state, CURRENCY)).toBe(144);
        expect(terminal.state.ledger).toHaveLength(4);
        expect(terminal.state.ledger.slice(2).map((entry) => [entry.accountId, entry.delta, entry.reason])).toEqual([
          [escrowId, -amount, terminalKind],
          [destinationId, amount, terminalKind],
        ]);
        expect(state).toEqual(before);
      },
    ), { seed: 20261203, numRuns: 100 });
  });

  it('applies multiple operations against staged balances in request order', () => {
    const state = createEconomyFixture();
    setSettlementBalance(state, 0, FOOD, 10);
    setSettlementBalance(state, 1, FOOD, 0);
    setSettlementBalance(state, 2, FOOD, 0);
    const first = settlementAccountId(0, FOOD);
    const second = settlementAccountId(1, FOOD);
    const third = settlementAccountId(2, FOOD);

    const result = applyEconomyOperations({
      state,
      monthIndex: 1,
      historyComplete: true,
      operations: [
        { kind: 'transfer_resources', sourceAccountId: first, destinationAccountId: second, resourceId: FOOD, quantity: 6, commandExecutionId: 'command_transfer_1' },
        { kind: 'transfer_resources', sourceAccountId: second, destinationAccountId: third, resourceId: FOOD, quantity: 4, commandExecutionId: 'command_transfer_1' },
        { kind: 'transfer_resources', sourceAccountId: first, destinationAccountId: third, resourceId: FOOD, quantity: 5, commandExecutionId: 'command_transfer_1' },
      ] satisfies EconomyOperation[],
    });
    expect(result).toEqual({ ok: false, code: 'INSUFFICIENT_RESOURCES' });

    const staged = applyEconomyOperations({
      state,
      monthIndex: 1,
      historyComplete: true,
      operations: [
        { kind: 'transfer_resources', sourceAccountId: first, destinationAccountId: second, resourceId: FOOD, quantity: 6, commandExecutionId: 'command_transfer_1' },
        { kind: 'transfer_resources', sourceAccountId: second, destinationAccountId: third, resourceId: FOOD, quantity: 4, commandExecutionId: 'command_transfer_1' },
        { kind: 'transfer_resources', sourceAccountId: first, destinationAccountId: third, resourceId: FOOD, quantity: 4, commandExecutionId: 'command_transfer_1' },
      ] satisfies EconomyOperation[],
    });
    expect(staged.ok).toBe(true);
    if (!staged.ok) return;
    expect(accountOf(staged.state, first).balance).toBe(0);
    expect(accountOf(staged.state, second).balance).toBe(2);
    expect(accountOf(staged.state, third).balance).toBe(8);
    expect(staged.state.ledger).toHaveLength(6);
  });

  it('accepts the exact ledger month bound and rejects one entry over it', () => {
    const exact = createEconomyFixture();
    addFoodLedgerEntries(exact, 1, 466);
    const exactResult = transfer(exact, settlementAccountId(0, FOOD), settlementAccountId(1, FOOD), FOOD, 1);
    expect(exactResult.ok).toBe(true);
    if (exactResult.ok) expect(exactResult.state.ledger).toHaveLength(468);

    const over = createEconomyFixture();
    addFoodLedgerEntries(over, 1, 467);
    const before = structuredClone(over);
    expect(transfer(over, settlementAccountId(0, FOOD), settlementAccountId(1, FOOD), FOOD, 1))
      .toEqual({ ok: false, code: 'LEDGER_MONTH_BUDGET_EXCEEDED' });
    expect(over).toEqual(before);

    const monthZeroExact = createEconomyFixture();
    addFoodLedgerEntries(monthZeroExact, 0, 254);
    const monthZeroResult = transfer(monthZeroExact, settlementAccountId(0, FOOD), settlementAccountId(1, FOOD), FOOD, 1, 0);
    expect(monthZeroResult.ok).toBe(true);

    const monthZeroOver = createEconomyFixture();
    addFoodLedgerEntries(monthZeroOver, 0, 255);
    expect(transfer(monthZeroOver, settlementAccountId(0, FOOD), settlementAccountId(1, FOOD), FOOD, 1, 0))
      .toEqual({ ok: false, code: 'LEDGER_MONTH_BUDGET_EXCEEDED' });
  });

  it('accepts the exact 936-entry suffix and rejects one entry over it', () => {
    const exact = createEconomyFixture();
    addFoodLedgerEntries(exact, 1, 468);
    addFoodLedgerEntries(exact, 2, 466);
    const exactResult = transfer(exact, settlementAccountId(0, FOOD), settlementAccountId(1, FOOD), FOOD, 1, 2);
    expect(exactResult.ok).toBe(true);
    if (exactResult.ok) {
      expect(exactResult.state.ledger).toHaveLength(936);
      expect(exactResult.state.ledgerSequence).toBe(936);
    }

    const over = createEconomyFixture();
    addFoodLedgerEntries(over, 1, 468);
    addFoodLedgerEntries(over, 2, 467);
    const before = structuredClone(over);
    expect(transfer(over, settlementAccountId(0, FOOD), settlementAccountId(1, FOOD), FOOD, 1, 2))
      .toEqual({ ok: false, code: 'LEDGER_MONTH_BUDGET_EXCEEDED' });
    expect(over).toEqual(before);
  });

  it('rejects an underfunded escrow deposit and a payment that would overflow its destination', () => {
    const underfunded = createEconomyFixture();
    setSettlementBalance(underfunded, 0, CURRENCY, 3);
    setSettlementBalance(underfunded, 1, CURRENCY, 45);
    expect(totalBalance(underfunded, CURRENCY)).toBe(144);
    const underfundedBefore = structuredClone(underfunded);
    expect(applyEconomyOperations({
      state: underfunded,
      monthIndex: 1,
      historyComplete: true,
      operations: [{
        kind: 'escrow_deposit',
        contractId: 'contract_currency_a',
        resourceId: CURRENCY,
        sourceAccountId: settlementAccountId(0, CURRENCY),
        amount: 4,
        commandExecutionId: 'command_contract_1',
      }],
    })).toEqual({ ok: false, code: 'INSUFFICIENT_RESOURCES' });
    expect(underfunded).toEqual(underfundedBefore);

    const overflow = createEconomyFixture();
    const deposit = applyEconomyOperations({
      state: overflow,
      monthIndex: 1,
      historyComplete: true,
      operations: [{
        kind: 'escrow_deposit',
        contractId: 'contract_food_a',
        resourceId: FOOD,
        sourceAccountId: settlementAccountId(0, FOOD),
        amount: 5,
        commandExecutionId: 'command_contract_1',
      }],
    });
    expect(deposit.ok).toBe(true);
    if (!deposit.ok) return;
    setSettlementBalance(deposit.state, 1, FOOD, MAX_AMOUNT);
    const overflowBefore = structuredClone(deposit.state);
    expect(applyEconomyOperations({
      state: deposit.state,
      monthIndex: 1,
      historyComplete: true,
      operations: [{
        kind: 'escrow_payment',
        contractId: 'contract_food_a',
        resourceId: FOOD,
        destinationAccountId: settlementAccountId(1, FOOD),
        commandExecutionId: 'command_contract_1',
      }],
    })).toEqual({ ok: false, code: 'ACCOUNT_OVERFLOW' });
    expect(deposit.state).toEqual(overflowBefore);
  });

  it('conserves a non-currency escrow deposit and refund', () => {
    const state = createEconomyFixture();
    const sourceId = settlementAccountId(0, FOOD);
    const destinationId = settlementAccountId(1, FOOD);
    const escrowId = escrowAccountId('contract_food_a', FOOD);
    const totalBefore = totalBalance(state, FOOD);

    const deposit = applyEconomyOperations({
      state,
      monthIndex: 1,
      historyComplete: true,
      operations: [{
        kind: 'escrow_deposit',
        contractId: 'contract_food_a',
        resourceId: FOOD,
        sourceAccountId: sourceId,
        amount: 5,
        commandExecutionId: 'command_contract_1',
      }],
    });
    expect(deposit.ok).toBe(true);
    if (!deposit.ok) return;
    expect(totalBalance(deposit.state, FOOD)).toBe(totalBefore);
    expect(totalBalance(deposit.state, CURRENCY)).toBe(144);

    const refund = applyEconomyOperations({
      state: deposit.state,
      monthIndex: 1,
      historyComplete: true,
      operations: [{
        kind: 'escrow_refund',
        contractId: 'contract_food_a',
        resourceId: FOOD,
        destinationAccountId: destinationId,
        commandExecutionId: 'command_contract_1',
      }],
    });
    expect(refund.ok).toBe(true);
    if (!refund.ok) return;
    expect(refund.state.accounts.some((account) => account.accountId === escrowId)).toBe(false);
    expect(totalBalance(refund.state, FOOD)).toBe(totalBefore);
    expect(totalBalance(refund.state, CURRENCY)).toBe(144);
    expect(accountOf(refund.state, destinationId).balance)
      .toBe(settlementAccountOf(state, 1, FOOD).balance + 5);
  });

  it('keeps the exact 144 currency treasury across a generated sequence of transfers', () => {
    fc.assert(fc.property(
      fc.array(fc.integer({ min: 0, max: 24 }), { minLength: 1, maxLength: 8 }),
      fc.array(fc.integer({ min: 0, max: 5 }), { minLength: 8, maxLength: 8 }),
      (amounts, targetIndexes) => {
        let state = createEconomyFixture();
        for (const [index, amount] of amounts.entries()) {
          const destinationIndex = targetIndexes[index]!;
          if (amount === 0 || destinationIndex === 0) continue;
          const result = applyEconomyOperations({
            state,
            monthIndex: 1,
            historyComplete: true,
            operations: [{
              kind: 'transfer_resources',
              sourceAccountId: settlementAccountId(0, CURRENCY),
              destinationAccountId: settlementAccountId(destinationIndex, CURRENCY),
              resourceId: CURRENCY,
              quantity: amount,
              commandExecutionId: `command_transfer_${index + 1}`,
            }],
          });
          if (result.ok) state = result.state;
          expect(totalBalance(state, CURRENCY)).toBe(144);
          expect(state.accounts.every((account) => account.balance >= 0)).toBe(true);
        }
      },
    ), { seed: 20261203, numRuns: 50 });
  });

  it('keeps the definition of a settlement account and escrow identity exact', () => {
    const state = createEconomyFixture();
    const badSettlement = state.accounts.findIndex((account) => account.accountId === settlementAccountId(3, MATERIALS));
    state.accounts[badSettlement] = { ...state.accounts[badSettlement]!, accountId: 'account_mismatched' } as never;
    expect(transfer(state, settlementAccountId(0, FOOD), settlementAccountId(1, FOOD), FOOD, 1))
      .toEqual({ ok: false, code: 'INVALID_STATE' });

    const escrowState = createEconomyFixture();
    escrowState.accounts.push({
      kind: 'escrow',
      accountId: 'account_not_derived',
      contractId: 'contract_bad',
      resourceId: CURRENCY,
      balance: 5,
    });
    expect(transfer(escrowState, settlementAccountId(0, FOOD), settlementAccountId(1, FOOD), FOOD, 1))
      .toEqual({ ok: false, code: 'INVALID_STATE' });

    const contentState = createEconomyFixture();
    expect(settlementAccountOf(contentState, 5, FOOD).balance).toBe(18);
    expect(totalBalance(contentState, CURRENCY)).toBe(144);
  });

  it('rejects incomplete ledger history and a settlement month outside the calendar', () => {
    const state = createEconomyFixture();
    const result = applyEconomyOperations({
      state,
      monthIndex: 1,
      historyComplete: false,
      operations: [{
        kind: 'transfer_resources',
        sourceAccountId: settlementAccountId(0, FOOD),
        destinationAccountId: settlementAccountId(1, FOOD),
        resourceId: FOOD,
        quantity: 1,
        commandExecutionId: 'command_transfer_1',
      }],
    });
    expect(result).toEqual({ ok: false, code: 'BUDGET_HISTORY_INCOMPLETE' });

    expect(transfer(state, settlementAccountId(0, FOOD), settlementAccountId(1, FOOD), FOOD, 1, -1))
      .toEqual({ ok: false, code: 'INVALID_MONTH' });
    expect(transfer(state, settlementAccountId(0, FOOD), settlementAccountId(1, FOOD), FOOD, 1, 119_988))
      .toEqual({ ok: false, code: 'INVALID_MONTH' });
  });
});
