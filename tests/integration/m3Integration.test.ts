import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { advanceM3Month, executeM3Command, type M3ArchiveBudgetContext } from '../../src/simulation/core/engine';
import { compareStableIds } from '../../src/simulation/core/ids';
import { M2_RULES_BASELINE } from '../../src/simulation/core/m2Rules';
import { ContentRegistry, createM3MapRegistry } from '../../src/simulation/core/registry';
import { createM3World } from '../../src/simulation/core/state';
import type { M3BudgetEmission } from '../../src/simulation/core/m3Budget';
import type { ActorId, M3WorldState } from '../../src/simulation/core/types';

function currentMonthHistory(state: M3WorldState) {
  const currentMonthEvents = state.events.filter((event) => event.monthIndex === state.clock.monthIndex);
  const emissions: M3BudgetEmission[] = currentMonthEvents.flatMap((event) => {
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
      legacyEventCount: currentMonthEvents.filter((event) => !('eventFormatVersion' in event)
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

/** Archive context for the not-yet-started month after the current clock. */
function nextMonthHistory(state: M3WorldState): M3ArchiveBudgetContext {
  const targetMonthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
      headRevision: state.revision,
      terminalSettlement: null,
      deliveryReceipt: null,
    }])),
    budget: {
      monthIndex: targetMonthIndex,
      targetMonthStatus: 'next',
      legacyEventCount: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger
        .filter((entry) => entry.monthIndex >= targetMonthIndex - 1).length,
    },
  };
}

/** Registry clone whose pinned M2 rules force every living character to die each month. */
function forcedMortalityRegistry(): ContentRegistry {
  const definitions = createM3MapRegistry().definitions().map((definition) => definition.id === 'core:m2-rules'
    ? { ...definition, data: { ...M2_RULES_BASELINE, mortalityBands: [{ maxAgeMonthsExclusive: null, hazardBP: 10_000 }] } }
    : definition);
  return new ContentRegistry([{ id: 'test', version: '1.0.0', definitions }]);
}

function oldHolderMortalityRegistry(): ContentRegistry {
  const definitions = createM3MapRegistry().definitions().map((definition) => definition.id === 'core:m2-rules'
    ? { ...definition, data: { ...M2_RULES_BASELINE, mortalityBands: [
      { maxAgeMonthsExclusive: 300, hazardBP: 0 },
      { maxAgeMonthsExclusive: null, hazardBP: 10_000 },
    ] } }
    : definition);
  return new ContentRegistry([{ id: 'test', version: '1.0.0', definitions }]);
}

function delayedHolderMortalityRegistry(): ContentRegistry {
  const definitions = createM3MapRegistry().definitions().map((definition) => definition.id === 'core:m2-rules'
    ? { ...definition, data: { ...M2_RULES_BASELINE, mortalityBands: [
      { maxAgeMonthsExclusive: 314, hazardBP: 0 },
      { maxAgeMonthsExclusive: null, hazardBP: 10_000 },
    ] } }
    : definition);
  return new ContentRegistry([{ id: 'test', version: '1.0.0', definitions }]);
}

function issueAndAcceptDelivery(
  input: M3WorldState,
  issuerCharacterId: ActorId,
  recipientCharacterId: ActorId,
  suffix: string,
): M3WorldState {
  const world = (characterId: ActorId): M3WorldState => ({
    ...input,
    politics: { ...input.politics, controlledCharacterId: characterId },
  });
  const issuerWorld = world(issuerCharacterId);
  const issuerOffice = issuerWorld.politics.offices.find((office) => office.holderId === issuerCharacterId)!;
  const issuerAccount = issuerWorld.economy.accounts.find((account) => account.kind === 'settlement'
    && account.settlementId === issuerOffice.settlementId
    && account.resourceId === 'shinobi-m3:resource-currency')!;
  const destination = issuerWorld.economy.accounts.find((account) => account.kind === 'settlement'
    && account.settlementId === 'shinobi-m3:settlement-s6'
    && account.resourceId === 'shinobi-m3:resource-food')!;
  const issued = executeM3Command(issuerWorld, {
    commandId: `mass-death-issue-${suffix}`,
    actorId: issuerWorld.controllerId,
    expectedRevision: issuerWorld.revision,
    kind: 'create_contract',
    payload: { actingCharacterId: issuerCharacterId, issuerAccountId: issuerAccount.accountId,
      objective: { kind: 'deliver_resource', resourceId: destination.resourceId, quantity: 1,
        destinationAccountId: destination.accountId }, deadlineMonthIndex: 12,
      rewardResourceId: issuerAccount.resourceId, rewardQuantity: 1 },
  }, currentMonthHistory(issuerWorld));
  if (issued.result.status !== 'applied') throw new Error(`Mass-death offer ${suffix} could not be issued: ${JSON.stringify(issued.result)}`);
  const recipientWorld = { ...issued.state, politics: { ...issued.state.politics, controlledCharacterId: recipientCharacterId } };
  const contract = recipientWorld.contracts.at(-1)!;
  const accepted = executeM3Command(recipientWorld, {
    commandId: `mass-death-accept-${suffix}`,
    actorId: recipientWorld.controllerId,
    expectedRevision: recipientWorld.revision,
    kind: 'accept_contract',
    payload: { actingCharacterId: recipientCharacterId, contractId: contract.contractId },
  }, currentMonthHistory(recipientWorld));
  if (accepted.result.status !== 'applied') throw new Error(`Mass-death contract ${suffix} could not be accepted: ${JSON.stringify(accepted.result)}`);
  const rewardAccount = accepted.state.economy.accounts.find((account) =>
    account.accountId === accepted.state.contracts.at(-1)?.recipientRewardAccountId);
  if (rewardAccount?.resourceId !== accepted.state.contracts.at(-1)?.rewardResourceId) {
    throw new Error(`Mass-death contract ${suffix} selected a reward account for the wrong resource`);
  }
  return accepted.state;
}

/** Issues an open reach-province offer from the lowest noncontrolled office holder. */
function issueTravelOffer(world: M3WorldState, deadlineMonthIndex: number, suffix: string): M3WorldState {
  const controlledCharacterId = world.politics.controlledCharacterId!;
  const issuerOffice = world.politics.offices.find((office) => office.holderId !== controlledCharacterId)!;
  const issuerCharacterId = issuerOffice.holderId!;
  const issuerAccount = world.economy.accounts.find((account) => account.kind === 'settlement'
    && account.settlementId === issuerOffice.settlementId
    && account.resourceId === 'shinobi-m3:resource-currency')!;
  const issuerWorld = { ...world, politics: { ...world.politics, controlledCharacterId: issuerCharacterId } };
  const issued = executeM3Command(issuerWorld, {
    commandId: `monthly-issue-${suffix}`,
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
  if (issued.result.status !== 'applied') throw new Error(`Monthly travel offer fixture failed: ${issued.result.status}`);
  return { ...issued.state, politics: { ...issued.state.politics, controlledCharacterId } };
}

interface StagedAcceptedTravel {
  readonly state: M3WorldState;
  readonly contractId: string;
  readonly escrowAccountId: string;
  readonly issuerAccountId: string;
  readonly recipientId: string;
  readonly rewardAccountId: string;
  readonly activityId: string;
  readonly goalId: string;
  readonly targetProvinceId: string;
}

/** Stages an already-accepted contract with an in-flight bound route (fixture setup, not command evidence). */
function stageAcceptedTravel(
  world: M3WorldState,
  options: { readonly deadlineMonthIndex?: number; readonly remainingMonths?: number; readonly suffix: string },
): StagedAcceptedTravel {
  const offered = issueTravelOffer(world, options.deadlineMonthIndex ?? 12, options.suffix);
  const contract = offered.contracts[0]!;
  const objective = contract.objective;
  if (objective.kind !== 'reach_province') throw new Error('Fixture requires a reach-province contract');
  const content = createM3MapRegistry().m1Content()!;
  const edge = content.routeEdges.find((candidate) => candidate.toLocationId === objective.targetProvinceId
    && candidate.durationMonths === 1);
  if (!edge) throw new Error('Fixture route edge is unavailable');
  const recipient = offered.characters
    .filter((character) => character.status === 'living'
      && character.characterId !== offered.politics.controlledCharacterId
      && character.characterId !== contract.issuerCharacterId)
    .sort((left, right) => compareStableIds(left.characterId, right.characterId))[0]!;
  const rewardAccount = offered.economy.accounts.find((account) => account.kind === 'settlement'
    && account.resourceId === contract.rewardResourceId)!;
  const goalId = `monthly-goal-${options.suffix}`;
  const activityId = `monthly-activity-${options.suffix}`;
  const remainingMonths = options.remainingMonths ?? 1;
  const state: M3WorldState = {
    ...offered,
    contracts: [{
      ...contract,
      status: 'accepted',
      recipientCharacterId: recipient.characterId,
      recipientRewardAccountId: rewardAccount.accountId,
    }],
    goals: [...offered.goals, {
      goalId,
      templateGoalId: contract.contractId,
      actorId: recipient.characterId,
      kind: 'reach_province',
      targetProvinceId: objective.targetProvinceId,
      contractId: contract.contractId,
      status: 'open',
      cycleIndex: 0,
      progress: 0,
      createdMonthIndex: 0,
      waitMonths: 0,
    }],
    activities: [
      ...offered.activities.filter((activity) => activity.actorId !== recipient.characterId),
      {
        activityId,
        actorId: recipient.characterId,
        goalId,
        targetId: objective.targetProvinceId,
        startMonthIndex: 0,
        durationMonths: remainingMonths,
        remainingMonths,
        progress: 0,
        status: 'active',
        outcome: null,
        interruptionPolicy: 'contract_terminal',
        resourceReservations: [],
        kind: 'travel',
        edgeIds: [edge.edgeId],
        currentLegIndex: 0,
        currentLegRemaining: remainingMonths,
        contractId: contract.contractId,
      },
    ],
    characters: offered.characters.map((character) => character.characterId === recipient.characterId
      ? {
          ...character,
          locationId: edge.fromLocationId,
          activeActivityId: activityId,
          goalIds: [...character.goalIds, goalId].sort(compareStableIds),
        }
      : character),
  };
  return {
    state,
    contractId: contract.contractId,
    escrowAccountId: contract.escrowAccountId,
    issuerAccountId: contract.issuerAccountId,
    recipientId: recipient.characterId,
    rewardAccountId: rewardAccount.accountId,
    activityId,
    goalId,
    targetProvinceId: objective.targetProvinceId,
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
      const actorOpenGoals = offered.goals.filter((goal) => goal.actorId === actorId && goal.status === 'open');
      const legacyTravelOnly = caseId % 2 === 1;
      const replacementGoals = legacyTravelOnly ? actorOpenGoals.map((goal, index) => ({
        goalId: `legacy-travel-goal-${caseId}-${index}`,
        templateGoalId: goal.templateGoalId,
        actorId,
        kind: 'reach_location' as const,
        targetId: 'shinobi-m3:province-p1',
        status: 'open' as const,
        cycleIndex: 0,
        cycleOffset: index,
        progress: 0,
        createdMonthIndex: 0,
        waitMonths: 0,
      })) : actorOpenGoals;
      const replacementGoalIds = replacementGoals.map((goal) => goal.goalId);
      const state = {
        ...offered,
        goals: [
          ...offered.goals.filter((goal) => goal.actorId !== actorId || goal.status !== 'open'),
          ...replacementGoals,
        ],
        characters: offered.characters.map((character) => character.characterId === actorId
          ? {
              ...character,
              locationId: 'shinobi-m3:province-p8',
              goalIds: legacyTravelOnly ? replacementGoalIds : character.goalIds,
            }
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
      expect(outcome.state.goals).toHaveLength(state.goals.length + 1);
      expect(outcome.state.economy.accounts.some((account) => account.accountId === contract.escrowAccountId)).toBe(false);
      const boundGoal = outcome.state.goals.find((goal) => 'contractId' in goal && goal.contractId === contract.contractId);
      expect(boundGoal).toMatchObject({ actorId, status: 'completed', progress: 1 });
      expect(outcome.state.characters.find((character) => character.characterId === actorId)?.goalIds)
        .not.toContain(boundGoal?.goalId);
      expect(outcome.state.events.slice(-3).map((event) => event.type)).toEqual([
        'contract_accepted', 'contract_completed', 'contract_settled',
      ]);
      expect(outcome.state.events.some((event) => event.type === 'goal_cycle_completed'
        && event.payload.completedGoalId === boundGoal?.goalId)).toBe(false);
      expect(outcome.state.economy.accounts.find((account) => account.accountId === rewardAccount.accountId)?.balance)
        .toBe(rewardBalance + contract.rewardQuantity);
    }), { seed: 20261217, numRuns: 8, examples: [[1]] });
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

describe('M3 monthly advance coordinator', () => {
  it('completes and settles an accepted one-month route arrival exactly once', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 400 }), (seedIndex) => {
      const world = createM3World({ seed: `monthly-arrival-${seedIndex}`, registry: createM3MapRegistry() });
      const staged = stageAcceptedTravel(world, { suffix: `arrival-${seedIndex}` });
      const contract = staged.state.contracts[0]!;
      const rewardBefore = staged.state.economy.accounts.find((account) => account.accountId === staged.rewardAccountId)!.balance;
      const goalCount = staged.state.goals.length;
      const outcome = advanceM3Month({
        state: staged.state,
        archive: nextMonthHistory(staged.state),
        interruptionPolicy: 'none',
      });

      expect(outcome.result).toMatchObject({ status: 'applied', monthIndex: staged.state.clock.monthIndex + 1 });
      if (outcome.result.status !== 'applied') throw new Error('Monthly arrival was not applied');
      const types = outcome.result.events.map((event) => event.type);
      const arrival = types.indexOf('travel_edge_arrived');
      const completedActivity = types.indexOf('activity_completed');
      const completed = types.indexOf('contract_completed');
      const settled = types.indexOf('contract_settled');
      expect(arrival).toBeGreaterThanOrEqual(0);
      expect(completedActivity).toBeGreaterThan(arrival);
      expect(completed).toBeGreaterThan(completedActivity);
      expect(settled).toBeGreaterThan(completed);
      expect(types.filter((type) => type === 'contract_settled')).toHaveLength(1);
      expect(types).not.toContain('goal_cycle_completed');

      expect(outcome.state.contracts).toEqual([]);
      expect(outcome.state.economy.accounts.some((account) => account.accountId === staged.escrowAccountId)).toBe(false);
      expect(outcome.state.economy.accounts.find((account) => account.accountId === staged.rewardAccountId)!.balance)
        .toBe(rewardBefore + contract.rewardQuantity);

      const goal = outcome.state.goals.find((candidate) => candidate.goalId === staged.goalId)!;
      expect(goal).toMatchObject({ actorId: staged.recipientId, status: 'completed', progress: 1 });
      const recipient = outcome.state.characters.find((character) => character.characterId === staged.recipientId)!;
      expect(recipient.goalIds).not.toContain(staged.goalId);
      expect(recipient.activeActivityId).toBeNull();
      expect(outcome.state.goals).toHaveLength(goalCount);
      expect(outcome.state.goals.some((candidate) => candidate.actorId === staged.recipientId
        && candidate.status === 'open'
        && ('contractId' in candidate || (candidate as { kind: string }).kind === 'reach_province'))).toBe(false);
    }), { seed: 20261219, numRuns: 12 });
  });

  it('starts an NPC bound route in the contract phase and keeps it out of idle decisions', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 300 }), (seedIndex) => {
      const world = createM3World({ seed: `monthly-npc-${seedIndex}`, registry: createM3MapRegistry() });
      const offered = issueTravelOffer(world, 12, `npc-${seedIndex}`);
      const contractId = offered.contracts[0]!.contractId;
      const outcome = advanceM3Month({
        state: offered,
        archive: nextMonthHistory(offered),
        interruptionPolicy: 'none',
      });

      expect(outcome.result).toMatchObject({ status: 'applied' });
      if (outcome.result.status !== 'applied') throw new Error('NPC response month was not applied');
      const accepted = outcome.result.events.find((event) => event.type === 'contract_accepted'
        && event.payload.contractId === contractId);
      expect(accepted?.type).toBe('contract_accepted');
      if (!accepted || accepted.type !== 'contract_accepted') throw new Error('NPC acceptance is missing');
      expect(accepted.budgetClass).toBe('contract_monthly');
      const recipientId = accepted.payload.recipientCharacterId;
      expect(recipientId).not.toBe(offered.politics.controlledCharacterId);
      expect(recipientId).not.toBe(offered.contracts[0]!.issuerCharacterId);

      expect(outcome.state.contracts.find((candidate) => candidate.contractId === contractId)).toMatchObject({
        status: 'accepted',
        recipientCharacterId: recipientId,
      });
      const goal = outcome.state.goals.find((candidate) => 'contractId' in candidate
        && candidate.contractId === contractId);
      expect(goal).toMatchObject({ actorId: recipientId, status: 'open' });
      const activity = outcome.state.activities.find((candidate) => 'contractId' in candidate
        && candidate.contractId === contractId);
      expect(activity).toMatchObject({ actorId: recipientId, kind: 'travel' });
      expect(outcome.result.events.some((event) => event.type === 'goal_selected'
        && event.payload.characterId === recipientId)).toBe(false);
    }), { seed: 20261220, numRuns: 8 });
  });

  it('settles a stocked NPC delivery in one monthly response bundle', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 18 }), (quantity) => {
      const offered = createDeliveryOffer(`monthly-delivery-${quantity}`, quantity);
      const contract = offered.contracts[0]!;
      const destinationId = contract.objective.kind === 'deliver_resource'
        ? contract.objective.destinationAccountId : '';
      const beforeCurrency = offered.economy.accounts.filter((account) => account.resourceId === 'shinobi-m3:resource-currency')
        .reduce((sum, account) => sum + account.balance, 0);
      const outcome = advanceM3Month({ state: offered, archive: nextMonthHistory(offered), interruptionPolicy: 'none' });

      if (outcome.result.status !== 'applied') throw new Error(`NPC delivery month rejected: ${JSON.stringify(outcome.result)}`);
      expect(outcome.result).toMatchObject({ status: 'applied' });
      const contractEvents = outcome.result.events.filter((event) => 'contractId' in event.payload
        && event.payload.contractId === contract.contractId);
      expect(contractEvents.map((event) => event.type)).toEqual([
        'contract_accepted', 'resources_transferred', 'contract_delivery_progressed',
        'contract_completed', 'contract_settled',
      ]);
      expect(contractEvents.every((event) => event.budgetClass === 'contract_monthly')).toBe(true);
      expect(outcome.state.contracts.some((item) => item.contractId === contract.contractId)).toBe(false);
      const transfer = contractEvents.find((event) => event.type === 'resources_transferred');
      if (!transfer || transfer.type !== 'resources_transferred') throw new Error('NPC transfer is missing');
      expect(transfer.payload.destinationAccountId).toBe(destinationId);
      expect(transfer.payload.transferred).toBe(quantity);
      expect(transfer.payload.shortfall).toBe(0);
      const transferLedger = outcome.state.economy.ledger.filter((entry) => entry.monthIndex === 1 && entry.reason === 'contract_delivery');
      expect(transferLedger.some((entry) => entry.accountId === transfer.payload.sourceAccountId && entry.delta === -quantity)).toBe(true);
      expect(transferLedger.some((entry) => entry.accountId === destinationId && entry.delta === quantity)).toBe(true);
      const completion = contractEvents.find((event) => event.type === 'contract_completed');
      if (!completion || completion.type !== 'contract_completed') throw new Error('NPC completion is missing');
      const rewardAccountId = completion.payload.recipientAccountId;
      expect(outcome.state.economy.accounts.find((account) => account.accountId === rewardAccountId)!.balance)
        .toBeGreaterThan(offered.economy.accounts.find((account) => account.accountId === rewardAccountId)!.balance);
      expect(outcome.state.economy.accounts.filter((account) => account.resourceId === 'shinobi-m3:resource-currency')
        .reduce((sum, account) => sum + account.balance, 0)).toBe(beforeCurrency);
    }), { seed: 20261223, numRuns: 12, examples: [[3]] });
  });

  it('expires an overdue bound route before NPC response and refunds escrow exactly once', () => {
    const world = createM3World({ seed: 'monthly-expiry', registry: createM3MapRegistry() });
    const staged = stageAcceptedTravel(world, { suffix: 'expiry', deadlineMonthIndex: 0, remainingMonths: 2 });
    const contract = staged.state.contracts[0]!;
    const issuerBefore = staged.state.economy.accounts.find((account) => account.accountId === staged.issuerAccountId)!.balance;
    const outcome = advanceM3Month({
      state: staged.state,
      archive: nextMonthHistory(staged.state),
      interruptionPolicy: 'none',
    });

    expect(outcome.result).toMatchObject({ status: 'applied' });
    if (outcome.result.status !== 'applied') throw new Error('Expiry month was not applied');
    const types = outcome.result.events.map((event) => event.type);
    const interrupted = types.indexOf('activity_interrupted');
    const failed = types.indexOf('contract_failed');
    const settled = types.indexOf('contract_settled');
    expect(interrupted).toBeGreaterThanOrEqual(0);
    expect(failed).toBeGreaterThan(interrupted);
    expect(settled).toBeGreaterThan(failed);
    const failure = outcome.result.events.find((event) => event.type === 'contract_failed');
    if (!failure || failure.type !== 'contract_failed') throw new Error('Contract failure is missing');
    expect(failure.payload.reason).toBe('deadline');
    expect(outcome.state.contracts).toEqual([]);
    expect(outcome.state.activities.some((activity) => activity.activityId === staged.activityId)).toBe(false);
    expect(outcome.state.goals.find((goal) => goal.goalId === staged.goalId)?.status).toBe('cancelled');
    expect(outcome.state.characters.find((character) => character.characterId === staged.recipientId)?.activeActivityId).toBeNull();
    expect(outcome.state.economy.accounts.some((account) => account.accountId === staged.escrowAccountId)).toBe(false);
    expect(outcome.state.economy.accounts.find((account) => account.accountId === staged.issuerAccountId)!.balance)
      .toBe(issuerBefore + contract.rewardQuantity);
  });

  it('records a late arrival but expires the contract instead of paying its reward', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 200 }), (seedIndex) => {
      const world = createM3World({ seed: `monthly-late-arrival-${seedIndex}`, registry: createM3MapRegistry() });
      const staged = stageAcceptedTravel(world, { suffix: `late-${seedIndex}`, deadlineMonthIndex: 0, remainingMonths: 1 });
      const contract = staged.state.contracts[0]!;
      const issuerBefore = staged.state.economy.accounts.find((account) => account.accountId === staged.issuerAccountId)!.balance;
      const outcome = advanceM3Month({ state: staged.state, archive: nextMonthHistory(staged.state), interruptionPolicy: 'none' });

      expect(outcome.result).toMatchObject({ status: 'applied', monthIndex: 1 });
      if (outcome.result.status !== 'applied') throw new Error('Late arrival month was not committed');
      const events = outcome.result.events;
      expect(events.some((event) => event.type === 'travel_edge_arrived')).toBe(true);
      expect(events.some((event) => event.type === 'contract_failed' && event.payload.reason === 'deadline')).toBe(true);
      expect(events.some((event) => event.type === 'contract_completed')).toBe(false);
      expect(outcome.state.contracts).toEqual([]);
      expect(outcome.state.economy.accounts.some((account) => account.accountId === contract.escrowAccountId)).toBe(false);
      expect(outcome.state.economy.accounts.find((account) => account.accountId === staged.issuerAccountId)!.balance)
        .toBe(issuerBefore + contract.rewardQuantity);
    }), { seed: 20261222, numRuns: 12 });
  });

  it('fails and refunds a bound contract before its recipient death event', () => {
    const world = createM3World({ seed: 'monthly-death', registry: forcedMortalityRegistry() });
    const staged = stageAcceptedTravel(world, { suffix: 'death', remainingMonths: 2 });
    const contract = staged.state.contracts[0]!;
    const outcome = advanceM3Month({
      state: staged.state,
      archive: nextMonthHistory(staged.state),
      interruptionPolicy: 'none',
    });

    expect(outcome.result).toMatchObject({ status: 'applied' });
    if (outcome.result.status !== 'applied') throw new Error('Death month was not applied');
    const events = outcome.result.events;
    const interrupted = events.findIndex((event) => event.type === 'activity_interrupted');
    const failed = events.findIndex((event) => event.type === 'contract_failed');
    const settled = events.findIndex((event) => event.type === 'contract_settled');
    const death = events.findIndex((event) => event.type === 'character_died'
      && event.payload.characterId === staged.recipientId);
    expect(interrupted).toBeGreaterThanOrEqual(0);
    expect(failed).toBeGreaterThan(interrupted);
    expect(settled).toBeGreaterThan(failed);
    expect(death).toBeGreaterThan(settled);
    const failure = events.find((event) => event.type === 'contract_failed');
    if (!failure || failure.type !== 'contract_failed') throw new Error('Death contract failure is missing');
    expect(failure.payload.reason).toBe('recipient_death');
    expect(outcome.state.contracts).toEqual([]);
    expect(outcome.state.economy.accounts.some((account) => account.accountId === staged.escrowAccountId)).toBe(false);
    expect(outcome.state.economy.accounts.find((account) => account.accountId === staged.issuerAccountId)!.balance)
      .toBeGreaterThanOrEqual(contract.rewardQuantity);
  });

  it('keeps death contract causality local when many delivery recipients die together', () => {
    fc.assert(fc.asyncProperty(fc.integer({ min: 31, max: 31 }), async (controlledContractCount) => {
      const registry = delayedHolderMortalityRegistry();
      let world = structuredClone(createM3World({ seed: `monthly-death-causality-${controlledContractCount}`, registry }));
      const recipientS2 = world.politics.offices.find((office) => office.settlementId === 'shinobi-m3:settlement-s2')!.holderId!;
      const recipientS5 = world.politics.offices.find((office) => office.settlementId === 'shinobi-m3:settlement-s5')!.holderId!;
      const issuerS1 = world.politics.offices.find((office) => office.settlementId === 'shinobi-m3:settlement-s1')!.holderId!;
      const issuerS3 = world.politics.offices.find((office) => office.settlementId === 'shinobi-m3:settlement-s3')!.holderId!;
      world.politics.controlledCharacterId = recipientS2;
      const byRecipient = new Map<string, string[]>([[recipientS2, []], [recipientS5, []]]);

      for (let index = 0; index < 31; index += 1) {
        world = issueAndAcceptDelivery(world, index % 2 === 0 ? issuerS1 : issuerS3, recipientS2, `month0-${index}`);
        byRecipient.get(recipientS2)!.push(world.contracts.at(-1)!.contractId);
      }
      const firstAdvance = advanceM3Month({ state: world, archive: nextMonthHistory(world), interruptionPolicy: 'none' });
      if (firstAdvance.result.status !== 'applied') throw new Error(`First staging month failed: ${JSON.stringify(firstAdvance.result)}`);
      world = firstAdvance.state;

      const extraS2 = controlledContractCount - 31;
      for (let index = 0; index < extraS2; index += 1) {
        world = issueAndAcceptDelivery(world, issuerS1, recipientS2, `month1-s2-${index}`);
        byRecipient.get(recipientS2)!.push(world.contracts.at(-1)!.contractId);
      }
      world = issueAndAcceptDelivery(world, issuerS3, recipientS5, 'month1-s5');
      byRecipient.get(recipientS5)!.push(world.contracts.at(-1)!.contractId);
      const outcome = advanceM3Month({ state: world, archive: nextMonthHistory(world), interruptionPolicy: 'none' });

      if (outcome.result.status !== 'applied') throw new Error(`Mass-death month failed: ${JSON.stringify(outcome.result)}`);
      expect(outcome.result.status).toBe('applied');
      for (const recipientId of [recipientS2, recipientS5]) {
        const death = outcome.result.events.find((event) => event.type === 'character_died'
          && event.payload.characterId === recipientId);
        expect(death).toBeDefined();
        if (!death || death.type !== 'character_died') continue;
        const ownEvents = outcome.result.events.filter((event) => 'contractId' in event.payload
          && typeof event.payload.contractId === 'string'
          && byRecipient.get(recipientId)!.includes(event.payload.contractId)
          && (event.type === 'contract_failed' || event.type === 'contract_settled'));
        expect(death.causalRefs).toEqual(ownEvents.map((event) => event.id).sort(compareStableIds));
      }
    }), { seed: 20261226, numRuns: 2, examples: [[31]] });
  });

  it('pauses for controlled death before focused death when both occur in the same month', () => {
    fc.assert(fc.property(fc.boolean(), (focusControlled) => {
      const world = structuredClone(createM3World({
        seed: `monthly-pause-priority-${focusControlled}`,
        registry: forcedMortalityRegistry(),
      }));
      const controlledId = world.politics.controlledCharacterId!;
      const otherId = world.characters.filter((character) => character.status === 'living'
        && character.characterId !== controlledId).sort((left, right) => compareStableIds(left.characterId, right.characterId))[0]!.characterId;
      world.focusCharacterId = focusControlled ? controlledId : otherId;
      const outcome = advanceM3Month({ state: world, archive: nextMonthHistory(world), interruptionPolicy: 'important-events' });

      expect(outcome.result.status).toBe('interrupted');
      if (outcome.result.status !== 'interrupted') throw new Error('Important death did not interrupt the month');
      const controlledDeath = outcome.result.events.find((event) => event.type === 'character_died'
        && event.payload.characterId === controlledId);
      expect(controlledDeath).toBeDefined();
      expect(outcome.result).toMatchObject({ pauseReason: 'CONTROLLED_CHARACTER_DIED', eventId: controlledDeath?.id });
    }), { seed: 20261224, numRuns: 8, examples: [[false], [true]] });
  });

  it('does not let the newly controlled heir make an autonomous decision in the succession month', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 100 }), (seedIndex) => {
      const registry = oldHolderMortalityRegistry();
      const world = structuredClone(createM3World({ seed: `monthly-new-control-${seedIndex}`, registry }));
      const controlled = world.characters.filter((character) => character.ageMonths >= 300)
        .sort((left, right) => compareStableIds(left.characterId, right.characterId))[0]!;
      const heir = world.characters.filter((character) => character.ageMonths < 300)
        .sort((left, right) => compareStableIds(left.characterId, right.characterId))[0]!;
      world.politics.controlledCharacterId = controlled.characterId;
      world.parentage.push({ childId: heir.characterId, biologicalParentIds: [controlled.characterId],
        socialParentIds: [], establishedMonthIndex: 0 });
      const outcome = advanceM3Month({ state: world, archive: nextMonthHistory(world), interruptionPolicy: 'none' });

      expect(outcome.result).toMatchObject({ status: 'applied' });
      if (outcome.result.status !== 'applied') throw new Error('Succession month was rejected');
      expect(outcome.state.politics.controlledCharacterId).toBe(heir.characterId);
      expect(outcome.result.events.some((event) => event.type === 'goal_selected'
        && event.payload.characterId === heir.characterId)).toBe(false);
      expect(outcome.state.characters.find((character) => character.characterId === heir.characterId)?.activeActivityId).toBeNull();
    }), { seed: 20261225, numRuns: 8, examples: [[0]] });
  });

  it('orders inherited progress, economy settlement, contract expiry and idle decisions', () => {
    const world = createM3World({ seed: 'monthly-order', registry: createM3MapRegistry() });
    const staged = stageAcceptedTravel(world, { suffix: 'order', deadlineMonthIndex: 0, remainingMonths: 1 });
    const outcome = advanceM3Month({
      state: staged.state,
      archive: nextMonthHistory(staged.state),
      interruptionPolicy: 'none',
    });

    expect(outcome.result).toMatchObject({ status: 'applied' });
    if (outcome.result.status !== 'applied') throw new Error('Ordered month was not applied');
    const types = outcome.result.events.map((event) => event.type);
    expect(types[0]).toBe('month_advanced');
    const settlementIndices = types.flatMap((type, index) => type === 'settlement_month_settled' ? [index] : []);
    const contractIndices = types.flatMap((type, index) => type.startsWith('contract_') ? [index] : []);
    const idleIndices = types.flatMap((type, index) => type === 'goal_selected' ? [index] : []);
    expect(settlementIndices).toHaveLength(6);
    expect(contractIndices.length).toBeGreaterThan(0);
    expect(idleIndices.length).toBeGreaterThan(0);
    expect(Math.max(...settlementIndices)).toBeLessThan(Math.min(...contractIndices));
    expect(Math.max(...contractIndices)).toBeLessThan(Math.min(...idleIndices));
    expect(types.indexOf('travel_edge_arrived')).toBeGreaterThanOrEqual(0);
    expect(types.indexOf('travel_edge_arrived')).toBeLessThan(Math.min(...settlementIndices));
  });

  it('rejects a stale archive and rolls back an over-budget month without mutating the input', () => {
    const world = createM3World({ seed: 'monthly-budget', registry: createM3MapRegistry() });
    const before = JSON.stringify(world);

    const stale = nextMonthHistory(world);
    const staleOutcome = advanceM3Month({
      state: world,
      archive: { ...stale, budget: { ...stale.budget, targetMonthStatus: 'current' } },
      interruptionPolicy: 'none',
    });
    expect(staleOutcome.result).toMatchObject({ status: 'rejected', code: 'BUDGET_HISTORY_INCOMPLETE' });
    expect(staleOutcome.state).toBe(world);

    const emissions: M3BudgetEmission[] = Array.from({ length: 1_000 }, () => ({
      budgetClass: 'inherited_pipeline',
      source: 'monthly',
      commandExecutionId: 'cmd_over_budget',
      contractId: null,
      settlementId: null,
    }));
    const overBudget = nextMonthHistory(world);
    const outcome = advanceM3Month({
      state: world,
      archive: { ...overBudget, budget: { ...overBudget.budget, emissions } },
      interruptionPolicy: 'none',
    });
    expect(outcome.result).toMatchObject({ status: 'rejected', code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    expect(outcome.state).toBe(world);
    expect(JSON.stringify(world)).toBe(before);
  });
});
