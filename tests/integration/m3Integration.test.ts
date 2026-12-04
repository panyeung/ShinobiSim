import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { executeM3Command } from '../../src/simulation/core/engine';
import { createM3MapRegistry } from '../../src/simulation/core/registry';
import { createM3World } from '../../src/simulation/core/state';
import type { M3BudgetEmission } from '../../src/simulation/core/m3Budget';
import type { M3WorldState } from '../../src/simulation/core/types';

function currentMonthHistory(state: M3WorldState) {
  const emissions: M3BudgetEmission[] = state.events.flatMap((event) => {
    if (!('eventFormatVersion' in event) || event.eventFormatVersion !== 3) return [];
    const contractId = 'contractId' in event.payload && typeof event.payload.contractId === 'string'
      ? event.payload.contractId : null;
    const settlementId = event.type === 'settlement_month_settled' ? event.payload.settlementId : null;
    return [{
      budgetClass: event.budgetClass,
      source: event.budgetClass === 'initialization' ? 'initialization'
        : event.budgetClass === 'migration' ? 'migration'
          : event.budgetClass === 'public_command' ? 'public_command' : 'monthly',
      commandExecutionId: event.commandExecutionId,
      contractId,
      settlementId,
    }];
  });
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    budget: {
      monthIndex: state.clock.monthIndex,
      targetMonthStatus: 'current' as const,
      legacyEventCount: state.events.filter((event) => !('eventFormatVersion' in event)
        || event.eventFormatVersion !== 3).length,
      emissions,
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId),
      ledgerEntryCount: state.economy.ledger.filter((entry) => entry.monthIndex === state.clock.monthIndex).length,
      retainedLedgerSuffixCount: state.economy.ledger.length,
    },
  };
}

describe('M3 engine transaction', () => {
  it('rejects a public command whose acting character is not the controlled character without changing state', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 5 }), (officeIndex) => {
      const state = createM3World({ seed: `m3-engine-auth-${officeIndex}`, registry: createM3MapRegistry() });
      const office = state.politics.offices[officeIndex]!;
      const delegate = state.politics.controlledCharacterId!;
      const outcome = executeM3Command(state, {
        commandId: `m3-auth-${officeIndex}`,
        actorId: state.controllerId,
        expectedRevision: state.revision,
        kind: 'set_delegation',
        payload: {
          actingCharacterId: office.holderId!,
          officeId: office.officeId,
          delegateId: delegate,
          permissions: [`account.spend:${office.settlementId}`],
          expiresMonthIndex: null,
        },
      }, currentMonthHistory(state));

      expect(outcome.result).toMatchObject({ status: 'rejected', code: 'CONTROLLED_ACTOR_MISMATCH' });
      expect(outcome.state).toBe(state);
    }), { seed: 20261206, numRuns: 5 });
  });

  it('commits an authorized delegation once with a versioned event and replays it idempotently', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 120 }), (expiry) => {
      const state = createM3World({ seed: `m3-engine-delegation-${expiry}`, registry: createM3MapRegistry() });
      const office = state.politics.offices.find((candidate) => candidate.holderId === state.politics.controlledCharacterId)!;
      const delegateId = state.characters.find((character) => character.characterId !== office.holderId)!.characterId;
      const command = {
        commandId: `m3-grant-${expiry}`,
        actorId: state.controllerId,
        expectedRevision: state.revision,
        kind: 'set_delegation',
        payload: {
          actingCharacterId: office.holderId!,
          officeId: office.officeId,
          delegateId,
          permissions: [`account.spend:${office.settlementId}`],
          expiresMonthIndex: expiry,
        },
      } as const;
      const context = currentMonthHistory(state);
      const outcome = executeM3Command(state, command, context);

      expect(outcome.result).toMatchObject({ status: 'applied', revision: 1, duplicate: false });
      expect(outcome.state.politics.delegations).toHaveLength(1);
      expect(outcome.state.currentMonthCommandExecutionIds).toEqual([command.commandId]);
      expect(outcome.state.currentMonthEventCount).toBe(state.currentMonthEventCount + 1);
      expect(outcome.state.events.at(-1)).toMatchObject({
        eventFormatVersion: 3,
        type: 'delegation_granted',
        budgetClass: 'public_command',
        commandExecutionId: command.commandId,
        monthIndex: 0,
        sequence: state.eventSequence + 1,
      });
      expect(executeM3Command(outcome.state, command, context)).toMatchObject({
        result: { status: 'duplicate', duplicate: true, revision: 1 },
        state: outcome.state,
      });
    }), { seed: 20261207, numRuns: 20 });
  });

  it('transfers settlement resources only with source-account authority and preserves ledger balances', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 12 }), (quantity) => {
      const state = createM3World({ seed: `m3-engine-transfer-${quantity}`, registry: createM3MapRegistry() });
      const source = state.economy.accounts.find((account) => account.kind === 'settlement'
        && account.settlementId === 'shinobi-m3:settlement-s1' && account.resourceId === 'shinobi-m3:resource-food')!;
      const destination = state.economy.accounts.find((account) => account.kind === 'settlement'
        && account.settlementId === 'shinobi-m3:settlement-s2' && account.resourceId === 'shinobi-m3:resource-food')!;
      const controlled = state.politics.controlledCharacterId!;
      const outcome = executeM3Command(state, {
        commandId: `m3-transfer-${quantity}`,
        actorId: state.controllerId,
        expectedRevision: state.revision,
        kind: 'transfer_resources',
        payload: {
          actingCharacterId: controlled,
          sourceAccountId: source.accountId,
          destinationAccountId: destination.accountId,
          resourceId: source.resourceId,
          quantity,
        },
      }, currentMonthHistory(state));

      expect(outcome.result).toMatchObject({ status: 'applied', revision: 1 });
      expect(outcome.state.economy.accounts.find((account) => account.accountId === source.accountId)?.balance)
        .toBe(source.balance - quantity);
      expect(outcome.state.economy.accounts.find((account) => account.accountId === destination.accountId)?.balance)
        .toBe(destination.balance + quantity);
      expect(outcome.state.economy.ledger.slice(-2).map((entry) => entry.delta)).toEqual([-quantity, quantity]);
      expect(outcome.state.events.at(-1)).toMatchObject({
        type: 'resources_transferred',
        budgetClass: 'public_command',
        commandExecutionId: `m3-transfer-${quantity}`,
        payload: { requested: quantity, transferred: quantity, shortfall: 0, contractId: null, deliveryId: null },
      });
    }), { seed: 20261208, numRuns: 12 });
  });

  it('rejects a debit from another settlement without delegated authority atomically', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 4 }), (settlementIndex) => {
      const state = createM3World({ seed: `m3-engine-transfer-denied-${settlementIndex}`, registry: createM3MapRegistry() });
      const source = state.economy.accounts.find((account) => account.kind === 'settlement'
        && account.settlementId === `shinobi-m3:settlement-s${settlementIndex + 2}`
        && account.resourceId === 'shinobi-m3:resource-food')!;
      const destination = state.economy.accounts.find((account) => account.kind === 'settlement'
        && account.settlementId === 'shinobi-m3:settlement-s1' && account.resourceId === source.resourceId)!;
      const outcome = executeM3Command(state, {
        commandId: `m3-transfer-denied-${settlementIndex}`,
        actorId: state.controllerId,
        expectedRevision: state.revision,
        kind: 'transfer_resources',
        payload: {
          actingCharacterId: state.politics.controlledCharacterId!,
          sourceAccountId: source.accountId,
          destinationAccountId: destination.accountId,
          resourceId: source.resourceId,
          quantity: 1,
        },
      }, currentMonthHistory(state));

      expect(outcome.result).toMatchObject({ status: 'rejected', code: 'OFFICE_PERMISSION_DENIED' });
      expect(outcome.state).toBe(state);
    }), { seed: 20261209, numRuns: 5 });
  });

  it('rejects an underfunded transfer without changing account, ledger or archive state', () => {
    const state = createM3World({ seed: 'm3-engine-transfer-shortage', registry: createM3MapRegistry() });
    const source = state.economy.accounts.find((account) => account.kind === 'settlement'
      && account.settlementId === 'shinobi-m3:settlement-s1' && account.resourceId === 'shinobi-m3:resource-food')!;
    const destination = state.economy.accounts.find((account) => account.kind === 'settlement'
      && account.settlementId === 'shinobi-m3:settlement-s2' && account.resourceId === source.resourceId)!;
    const outcome = executeM3Command(state, {
      commandId: 'm3-transfer-underfunded',
      actorId: state.controllerId,
      expectedRevision: state.revision,
      kind: 'transfer_resources',
      payload: {
        actingCharacterId: state.politics.controlledCharacterId!,
        sourceAccountId: source.accountId,
        destinationAccountId: destination.accountId,
        resourceId: source.resourceId,
        quantity: source.balance + 1,
      },
    }, currentMonthHistory(state));

    expect(outcome.result).toMatchObject({ status: 'rejected', code: 'INVALID_COMMAND' });
    expect(outcome.state).toBe(state);
  });

  it('creates a funded contract atomically and records its escrow deposit', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 24 }), (rewardQuantity) => {
      const state = createM3World({ seed: `m3-engine-contract-create-${rewardQuantity}`, registry: createM3MapRegistry() });
      const issuer = state.economy.accounts.find((account) => account.kind === 'settlement'
        && account.settlementId === 'shinobi-m3:settlement-s1'
        && account.resourceId === 'shinobi-m3:resource-currency')!;
      const destination = state.economy.accounts.find((account) => account.kind === 'settlement'
        && account.settlementId === 'shinobi-m3:settlement-s6'
        && account.resourceId === 'shinobi-m3:resource-food')!;
      const command = {
        commandId: `m3-contract-create-${rewardQuantity}`,
        actorId: state.controllerId,
        expectedRevision: state.revision,
        kind: 'create_contract',
        payload: {
          actingCharacterId: state.politics.controlledCharacterId!,
          issuerAccountId: issuer.accountId,
          objective: {
            kind: 'deliver_resource',
            resourceId: destination.resourceId,
            quantity: 18,
            destinationAccountId: destination.accountId,
          },
          deadlineMonthIndex: 12,
          rewardResourceId: issuer.resourceId,
          rewardQuantity,
        },
      } as const;
      const outcome = executeM3Command(state, command, currentMonthHistory(state));

      expect(outcome.result).toMatchObject({ status: 'applied', revision: 1, duplicate: false });
      expect(outcome.state.contracts).toHaveLength(1);
      const contract = outcome.state.contracts[0]!;
      expect(contract).toMatchObject({
        issuerCharacterId: state.politics.controlledCharacterId,
        issuerAccountId: issuer.accountId,
        rewardQuantity,
        status: 'open',
      });
      expect(outcome.state.economy.accounts.find((account) => account.accountId === issuer.accountId)?.balance)
        .toBe(issuer.balance - rewardQuantity);
      expect(outcome.state.economy.accounts.find((account) => account.accountId === contract.escrowAccountId)?.balance)
        .toBe(rewardQuantity);
      expect(outcome.state.economy.ledger.slice(-2).map((entry) => entry.delta)).toEqual([-rewardQuantity, rewardQuantity]);
      expect(outcome.state.events.at(-1)).toMatchObject({
        type: 'contract_created',
        budgetClass: 'public_command',
        commandExecutionId: command.commandId,
        payload: { contractId: contract.contractId, issuerAccountId: issuer.accountId, rewardQuantity },
      });
      expect(executeM3Command(outcome.state, command, currentMonthHistory(outcome.state)).result)
        .toMatchObject({ status: 'duplicate', duplicate: true });
    }), { seed: 20261212, numRuns: 12 });
  });

  it('rejects an underfunded contract without creating escrow, contract or event state', () => {
    fc.assert(fc.property(fc.integer({ min: 25, max: 1_000 }), (rewardQuantity) => {
      const state = createM3World({ seed: `m3-engine-contract-underfunded-${rewardQuantity}`, registry: createM3MapRegistry() });
      const issuer = state.economy.accounts.find((account) => account.kind === 'settlement'
        && account.settlementId === 'shinobi-m3:settlement-s1'
        && account.resourceId === 'shinobi-m3:resource-currency')!;
      const destination = state.economy.accounts.find((account) => account.kind === 'settlement'
        && account.settlementId === 'shinobi-m3:settlement-s6'
        && account.resourceId === 'shinobi-m3:resource-food')!;
      const outcome = executeM3Command(state, {
        commandId: `m3-contract-underfunded-${rewardQuantity}`,
        actorId: state.controllerId,
        expectedRevision: state.revision,
        kind: 'create_contract',
        payload: {
          actingCharacterId: state.politics.controlledCharacterId!,
          issuerAccountId: issuer.accountId,
          objective: {
            kind: 'deliver_resource',
            resourceId: destination.resourceId,
            quantity: 18,
            destinationAccountId: destination.accountId,
          },
          deadlineMonthIndex: 12,
          rewardResourceId: issuer.resourceId,
          rewardQuantity,
        },
      }, currentMonthHistory(state));

      expect(outcome.result).toMatchObject({ status: 'rejected', code: 'INVALID_COMMAND' });
      expect(outcome.state).toBe(state);
    }), { seed: 20261213, numRuns: 12 });
  });
});
