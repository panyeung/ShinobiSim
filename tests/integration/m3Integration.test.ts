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
    const payloadContractId = 'contractId' in event.payload && typeof event.payload.contractId === 'string'
      ? event.payload.contractId : null;
    const settlementId = event.type === 'settlement_month_settled' ? event.payload.settlementId : null;
    const source = event.budgetClass === 'initialization' ? 'initialization'
      : event.budgetClass === 'migration' ? 'migration'
        : event.budgetClass === 'public_command' ? 'public_command' : 'monthly';
    return [{
      budgetClass: event.budgetClass,
      source,
      commandExecutionId: event.commandExecutionId,
      contractId: source === 'monthly' ? payloadContractId : null,
      settlementId,
    }];
  });
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
      headRevision: state.revision,
      terminalSettlement: null,
      deliveryReceipt: null,
    }])),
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

function createTravelOffer(seed: string, deadlineMonthIndex: number): M3WorldState {
  const world = createM3World({ seed, registry: createM3MapRegistry() });
  const controlledCharacterId = world.politics.controlledCharacterId!;
  const issuerOffice = world.politics.offices.find((office) => office.holderId !== controlledCharacterId)!;
  const issuerCharacterId = issuerOffice.holderId!;
  const issuerAccount = world.economy.accounts.find((account) => account.kind === 'settlement'
    && account.settlementId === issuerOffice.settlementId
    && account.resourceId === 'shinobi-m3:resource-currency')!;
  const issuerWorld = {
    ...world,
    politics: { ...world.politics, controlledCharacterId: issuerCharacterId },
  };
  const issued = executeM3Command(issuerWorld, {
    commandId: `fixture-issue-${seed}`,
    actorId: issuerWorld.controllerId,
    expectedRevision: issuerWorld.revision,
    kind: 'create_contract',
    payload: {
      actingCharacterId: issuerCharacterId,
      issuerAccountId: issuerAccount.accountId,
      objective: { kind: 'reach_province', targetProvinceId: 'shinobi-m3:province-p8' },
      deadlineMonthIndex,
      rewardResourceId: issuerAccount.resourceId,
      rewardQuantity: 1,
    },
  }, currentMonthHistory(issuerWorld));
  if (issued.result.status !== 'applied') throw new Error('Travel offer fixture could not issue its contract');
  return {
    ...issued.state,
    politics: { ...issued.state.politics, controlledCharacterId },
  };
}

function createDeliveryOffer(seed: string, quantity: number): M3WorldState {
  const world = createM3World({ seed, registry: createM3MapRegistry() });
  const controlledCharacterId = world.politics.controlledCharacterId!;
  const issuerOffice = world.politics.offices.find((office) => office.holderId !== controlledCharacterId)!;
  const issuerCharacterId = issuerOffice.holderId!;
  const issuerAccount = world.economy.accounts.find((account) => account.kind === 'settlement'
    && account.settlementId === issuerOffice.settlementId
    && account.resourceId === 'shinobi-m3:resource-currency')!;
  const destination = world.economy.accounts.find((account) => account.kind === 'settlement'
    && account.settlementId === 'shinobi-m3:settlement-s6'
    && account.resourceId === 'shinobi-m3:resource-food')!;
  const issuerWorld = {
    ...world,
    politics: { ...world.politics, controlledCharacterId: issuerCharacterId },
  };
  const issued = executeM3Command(issuerWorld, {
    commandId: `fixture-delivery-${seed}`,
    actorId: issuerWorld.controllerId,
    expectedRevision: issuerWorld.revision,
    kind: 'create_contract',
    payload: {
      actingCharacterId: issuerCharacterId,
      issuerAccountId: issuerAccount.accountId,
      objective: {
        kind: 'deliver_resource',
        resourceId: destination.resourceId,
        quantity,
        destinationAccountId: destination.accountId,
      },
      deadlineMonthIndex: 12,
      rewardResourceId: issuerAccount.resourceId,
      rewardQuantity: 1,
    },
  }, currentMonthHistory(issuerWorld));
  if (issued.result.status !== 'applied') throw new Error('Delivery offer fixture could not issue its contract');
  return {
    ...issued.state,
    politics: { ...issued.state.politics, controlledCharacterId },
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

  it('accepts a travel offer and starts its bound route only when it fits the inclusive deadline', () => {
    fc.assert(fc.property(fc.integer({ min: 6, max: 10 }), (deadlineMonthIndex) => {
      const state = createTravelOffer(`m3-engine-travel-${deadlineMonthIndex}`, deadlineMonthIndex);
      const contract = state.contracts[0]!;
      const actorId = state.politics.controlledCharacterId!;
      const accepted = executeM3Command(state, {
        commandId: `m3-accept-${deadlineMonthIndex}`,
        actorId: state.controllerId,
        expectedRevision: state.revision,
        kind: 'accept_contract',
        payload: { actingCharacterId: actorId, contractId: contract.contractId },
      }, currentMonthHistory(state));

      expect(accepted.result).toMatchObject({ status: 'applied' });
      const acceptedContract = accepted.state.contracts[0]!;
      const goal = accepted.state.goals.find((candidate) => 'contractId' in candidate
        && candidate.contractId === contract.contractId);
      expect(acceptedContract).toMatchObject({ status: 'accepted', recipientCharacterId: actorId });
      expect(goal).toMatchObject({ kind: 'reach_province', status: 'open', contractId: contract.contractId });

      const started = executeM3Command(accepted.state, {
        commandId: `m3-start-travel-${deadlineMonthIndex}`,
        actorId: accepted.state.controllerId,
        expectedRevision: accepted.state.revision,
        kind: 'start_travel',
        payload: { actingCharacterId: actorId, contractId: contract.contractId },
      }, currentMonthHistory(accepted.state));
      if (deadlineMonthIndex < 7) {
        expect(started.result).toMatchObject({ status: 'rejected', code: 'INVALID_COMMAND' });
        expect(started.state).toBe(accepted.state);
      } else {
        expect(started.result).toMatchObject({ status: 'applied' });
        const activity = started.state.activities.find((candidate) => candidate.kind === 'travel'
          && 'contractId' in candidate && candidate.contractId === contract.contractId);
        expect(activity).toMatchObject({
          actorId,
          goalId: goal?.goalId,
          targetId: 'shinobi-m3:province-p8',
          contractId: contract.contractId,
          startMonthIndex: 0,
          durationMonths: 7,
          remainingMonths: 7,
        });
        expect(started.state.events.at(-1)).toMatchObject({
          type: 'activity_started',
          budgetClass: 'public_command',
          commandExecutionId: `m3-start-travel-${deadlineMonthIndex}`,
          payload: { characterId: actorId, goalId: goal?.goalId, kind: 'travel', targetId: 'shinobi-m3:province-p8' },
        });
      }
    }), { seed: 20261214, numRuns: 6 });
  });

  it('completes an at-target travel acceptance in the same command transaction', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 8 }), (caseId) => {
      const offered = createTravelOffer(`m3-engine-at-target-${caseId}`, 12);
      const actorId = offered.politics.controlledCharacterId!;
      const state = {
        ...offered,
        characters: offered.characters.map((character) => character.characterId === actorId
          ? { ...character, locationId: 'shinobi-m3:province-p8' }
          : character),
      };
      const contract = state.contracts[0]!;
      const actorOffice = state.politics.offices.find((office) => office.holderId === actorId)!;
      const rewardAccount = state.economy.accounts.find((account) => account.kind === 'settlement'
        && account.settlementId === actorOffice.settlementId
        && account.resourceId === contract.rewardResourceId)!;
      const rewardBalance = rewardAccount.balance;
      const outcome = executeM3Command(state, {
        commandId: `m3-at-target-${caseId}`,
        actorId: state.controllerId,
        expectedRevision: state.revision,
        kind: 'accept_contract',
        payload: { actingCharacterId: actorId, contractId: contract.contractId },
      }, currentMonthHistory(state));

      expect(outcome.result, JSON.stringify(outcome.result)).toMatchObject({ status: 'applied' });
      expect(outcome.state.contracts).toEqual([]);
      expect(outcome.state.economy.accounts.some((account) => account.accountId === contract.escrowAccountId)).toBe(false);
      const boundGoal = outcome.state.goals.find((goal) => 'contractId' in goal && goal.contractId === contract.contractId);
      expect(boundGoal).toMatchObject({ actorId, status: 'completed', progress: 1 });
      expect(outcome.state.characters.find((character) => character.characterId === actorId)?.goalIds)
        .not.toContain(boundGoal?.goalId);
      expect(outcome.state.events.slice(-4).map((event) => event.type)).toEqual([
        'contract_accepted', 'goal_cycle_completed', 'contract_completed', 'contract_settled',
      ]);
      const cycle = outcome.state.events.at(-3)!;
      expect(cycle).toMatchObject({
        type: 'goal_cycle_completed',
        budgetClass: 'public_command',
        payload: { characterId: actorId, completedGoalId: boundGoal?.goalId },
      });
      if (cycle.type === 'goal_cycle_completed') {
        expect(outcome.state.goals.some((goal) => goal.goalId === cycle.payload.nextGoalId
          && goal.actorId === actorId && goal.status === 'open')).toBe(true);
      }
      expect(outcome.state.economy.accounts.find((account) => account.accountId === rewardAccount.accountId)?.balance)
        .toBe(rewardBalance + contract.rewardQuantity);
    }), { seed: 20261217, numRuns: 8 });
  });

  it('settles a linked delivery into the named destination and pays escrow once', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 18 }), (quantity) => {
      const state = createDeliveryOffer(`m3-engine-delivery-${quantity}`, quantity);
      const contract = state.contracts[0]!;
      const actorId = state.politics.controlledCharacterId!;
      const accepted = executeM3Command(state, {
        commandId: `m3-delivery-accept-${quantity}`,
        actorId: state.controllerId,
        expectedRevision: state.revision,
        kind: 'accept_contract',
        payload: { actingCharacterId: actorId, contractId: contract.contractId },
      }, currentMonthHistory(state));
      expect(accepted.result).toMatchObject({ status: 'applied' });
      const acceptedContract = accepted.state.contracts[0]!;

      const source = accepted.state.economy.accounts.find((account) => account.kind === 'settlement'
        && account.settlementId === 'shinobi-m3:settlement-s1'
        && account.resourceId === 'shinobi-m3:resource-food')!;
      const destination = accepted.state.economy.accounts.find((account) => account.accountId
        === (contract.objective.kind === 'deliver_resource' ? contract.objective.destinationAccountId : ''))!;
      const beforeSource = source.balance;
      const beforeDestination = destination.balance;
      const beforeIssuerTreasury = accepted.state.economy.accounts.find((account) => account.accountId === contract.issuerAccountId)!.balance;
      const rewardAccountId = acceptedContract.recipientRewardAccountId!;
      const beforeRewardBalance = accepted.state.economy.accounts.find((account) => account.accountId === rewardAccountId)!.balance;
      const deliveryId = `m3-delivery-receipt-${quantity}`;
      const outcome = executeM3Command(accepted.state, {
        commandId: `m3-delivery-${quantity}`,
        actorId: accepted.state.controllerId,
        expectedRevision: accepted.state.revision,
        kind: 'transfer_resources',
        payload: {
          actingCharacterId: actorId,
          sourceAccountId: source.accountId,
          destinationAccountId: destination.accountId,
          resourceId: source.resourceId,
          quantity,
          contractId: contract.contractId,
          deliveryId,
        },
      }, currentMonthHistory(accepted.state));

      expect(outcome.result).toMatchObject({ status: 'applied' });
      expect(outcome.state.contracts).toEqual([]);
      expect(outcome.state.economy.accounts.find((account) => account.accountId === source.accountId)?.balance)
        .toBe(beforeSource - quantity);
      expect(outcome.state.economy.accounts.find((account) => account.accountId === destination.accountId)?.balance)
        .toBe(beforeDestination + quantity);
      expect(outcome.state.economy.accounts.find((account) => account.accountId === contract.issuerAccountId)?.balance)
        .toBe(beforeIssuerTreasury);
      expect(outcome.state.economy.accounts.find((account) => account.accountId === rewardAccountId)?.balance)
        .toBe(beforeRewardBalance + contract.rewardQuantity);
      expect(outcome.state.economy.accounts.some((account) => account.accountId === contract.escrowAccountId)).toBe(false);
      expect(outcome.state.events.slice(-4).map((event) => event.type)).toEqual([
        'resources_transferred', 'contract_delivery_progressed', 'contract_completed', 'contract_settled',
      ]);
      expect(outcome.state.events.at(-4)).toMatchObject({
        payload: { contractId: contract.contractId, deliveryId, requested: quantity, transferred: quantity, shortfall: 0 },
      });
      expect(outcome.state.economy.accounts.filter((account) => account.resourceId === 'shinobi-m3:resource-currency')
        .reduce((sum, account) => sum + account.balance, 0)).toBe(144);
    }), { seed: 20261215, numRuns: 10 });
  });

  it('replays archived delivery receipts before stale revision and current actor checks', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 18 }), (quantity) => {
      const offered = createDeliveryOffer(`m3-engine-delivery-replay-${quantity}`, quantity);
      const actorId = offered.politics.controlledCharacterId!;
      const contract = offered.contracts[0]!;
      const accepted = executeM3Command(offered, {
        commandId: `m3-delivery-replay-accept-${quantity}`,
        actorId: offered.controllerId,
        expectedRevision: offered.revision,
        kind: 'accept_contract',
        payload: { actingCharacterId: actorId, contractId: contract.contractId },
      }, currentMonthHistory(offered));
      expect(accepted.result.status).toBe('applied');
      const source = accepted.state.economy.accounts.find((account) => account.kind === 'settlement'
        && account.settlementId === 'shinobi-m3:settlement-s1'
        && account.resourceId === 'shinobi-m3:resource-food')!;
      const destinationAccountId = contract.objective.kind === 'deliver_resource'
        ? contract.objective.destinationAccountId : '';
      const deliveryId = `m3-delivery-replay-receipt-${quantity}`;
      const delivered = executeM3Command(accepted.state, {
        commandId: `m3-delivery-replay-original-${quantity}`,
        actorId: accepted.state.controllerId,
        expectedRevision: accepted.state.revision,
        kind: 'transfer_resources',
        payload: {
          actingCharacterId: actorId,
          sourceAccountId: source.accountId,
          destinationAccountId,
          resourceId: source.resourceId,
          quantity,
          contractId: contract.contractId,
          deliveryId,
        },
      }, currentMonthHistory(accepted.state));
      expect(delivered.result.status).toBe('applied');
      const receipt = delivered.state.events.find((event) => event.type === 'resources_transferred'
        && event.payload.deliveryId === deliveryId);
      const terminalSettlement = delivered.state.events.find((event) => event.type === 'contract_settled'
        && event.payload.contractId === contract.contractId);
      expect(receipt).toBeDefined();
      expect(terminalSettlement).toBeDefined();
      const nextController = delivered.state.characters.find((character) => character.characterId !== actorId)!.characterId;
      const replayState = {
        ...delivered.state,
        commandLog: [],
        politics: { ...delivered.state.politics, controlledCharacterId: nextController },
      };
      const archive = {
        ...currentMonthHistory(replayState),
        contractFactsById: {
          [contract.contractId]: {
            headRevision: replayState.revision,
            terminalSettlement: terminalSettlement as Extract<typeof terminalSettlement, { type: 'contract_settled' }> | null,
            deliveryReceipt: receipt as Extract<typeof receipt, { type: 'resources_transferred' }> | null,
          },
        },
      };
      const replayCommand = {
        commandId: `m3-delivery-replay-new-${quantity}`,
        actorId: replayState.controllerId,
        expectedRevision: replayState.revision - 1,
        kind: 'transfer_resources' as const,
        payload: {
          actingCharacterId: actorId,
          sourceAccountId: source.accountId,
          destinationAccountId,
          resourceId: source.resourceId,
          quantity,
          contractId: contract.contractId,
          deliveryId,
        },
      };
      const replayed = executeM3Command(replayState, replayCommand, archive);
      expect(replayed.result).toMatchObject({ status: 'duplicate', duplicate: true, revision: replayState.revision });
      expect(replayed.state).toBe(replayState);

      const changed = executeM3Command(replayState, {
        ...replayCommand,
        commandId: `${replayCommand.commandId}-changed`,
        payload: { ...replayCommand.payload, quantity: quantity + 1 },
      }, archive);
      expect(changed.result).toMatchObject({ status: 'rejected', code: 'DELIVERY_ID_REUSED' });
      expect(changed.state).toBe(replayState);
    }), { seed: 20261218, numRuns: 6 });
  });

  it('cancels an active bound route, interrupts its activity and refunds escrow atomically', () => {
    fc.assert(fc.property(fc.integer({ min: 7, max: 12 }), (deadlineMonthIndex) => {
      const issued = createTravelOffer(`m3-engine-cancel-${deadlineMonthIndex}`, deadlineMonthIndex);
      const contract = issued.contracts[0]!;
      const actorId = issued.politics.controlledCharacterId!;
      const accepted = executeM3Command(issued, {
        commandId: `m3-cancel-accept-${deadlineMonthIndex}`,
        actorId: issued.controllerId,
        expectedRevision: issued.revision,
        kind: 'accept_contract',
        payload: { actingCharacterId: actorId, contractId: contract.contractId },
      }, currentMonthHistory(issued));
      expect(accepted.result).toMatchObject({ status: 'applied' });
      const started = executeM3Command(accepted.state, {
        commandId: `m3-cancel-start-${deadlineMonthIndex}`,
        actorId: accepted.state.controllerId,
        expectedRevision: accepted.state.revision,
        kind: 'start_travel',
        payload: { actingCharacterId: actorId, contractId: contract.contractId },
      }, currentMonthHistory(accepted.state));
      expect(started.result).toMatchObject({ status: 'applied' });
      const issuerBalanceBeforeRefund = started.state.economy.accounts.find((account) => account.accountId === contract.issuerAccountId)!.balance;
      const cancelled = executeM3Command(started.state, {
        commandId: `m3-cancel-${deadlineMonthIndex}`,
        actorId: started.state.controllerId,
        expectedRevision: started.state.revision,
        kind: 'cancel_contract',
        payload: { actingCharacterId: actorId, contractId: contract.contractId },
      }, currentMonthHistory(started.state));

      expect(cancelled.result).toMatchObject({ status: 'applied' });
      expect(cancelled.state.contracts).toEqual([]);
      expect(cancelled.state.activities).toEqual([]);
      expect(cancelled.state.characters.find((character) => character.characterId === actorId)?.activeActivityId).toBeNull();
      expect(cancelled.state.goals.find((goal) => 'contractId' in goal && goal.contractId === contract.contractId)?.status)
        .toBe('cancelled');
      expect(cancelled.state.economy.accounts.find((account) => account.accountId === contract.issuerAccountId)?.balance)
        .toBe(issuerBalanceBeforeRefund + contract.rewardQuantity);
      expect(cancelled.state.economy.accounts.some((account) => account.accountId === contract.escrowAccountId)).toBe(false);
      expect(cancelled.state.events.slice(-3).map((event) => event.type)).toEqual([
        'activity_interrupted', 'contract_cancelled', 'contract_settled',
      ]);
      expect(cancelled.state.events.at(-2)).toMatchObject({ payload: { reason: 'recipient_request', cancelledByCharacterId: actorId } });
    }), { seed: 20261216, numRuns: 6 });
  });
});
