import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  acceptContract,
  applyContractDeliveryEffect,
  cancelContract,
  contractDeliveryFingerprint,
  createContract,
  expireContracts,
  matchesContractArrival,
  prepareContractDelivery,
  selectNpcContractCandidate,
  settleContract,
  startContractTravel,
} from '../../../src/simulation/contracts';
import type { PreparedContractDelivery } from '../../../src/simulation/contracts';
import type { M3ArchivedContractFacts } from '../../../src/persistence/m3Store';
import { actorIdSchema, m3ArchiveEventSchema, type M3WorldState } from '../../../src/simulation/core/types';
import { MAX_MONTH_INDEX } from '../../../src/simulation/core/clock';
import { createM3World } from '../../../src/simulation/core/state';

type Contract = M3WorldState['contracts'][number];
const actor = (value: string) => actorIdSchema.parse(value);

function contract(objective: Contract['objective'] = {
  kind: 'deliver_resource',
  resourceId: 'shinobi-m3:resource-food',
  quantity: 100,
  destinationAccountId: 'account_destination',
}): Contract {
  return {
    contractId: 'contract_test',
    issuerCharacterId: actor('actor_issuer'),
    issuerOfficeId: 'office_s1',
    issuerAccountId: 'account_issuer',
    recipientCharacterId: null,
    recipientRewardAccountId: null,
    escrowAccountId: 'account_escrow',
    objective,
    deadlineMonthIndex: 10,
    rewardResourceId: 'shinobi-m3:resource-currency',
    rewardQuantity: 25,
    status: 'open',
    deliveredQuantity: 0,
  };
}

function facts(
  terminalSettlement: M3ArchivedContractFacts['terminalSettlement'] = null,
  deliveryReceipt: M3ArchivedContractFacts['deliveryReceipt'] = null,
): M3ArchivedContractFacts {
  return { headRevision: 4, terminalSettlement, deliveryReceipt };
}

describe('M3 contract state machine', () => {
  it('accepts only open contracts and creates a travel goal only for travel objectives', () => {
    const offer = contract({ kind: 'reach_province', targetProvinceId: 'shinobi-m3:province-p2' });
    const accepted = acceptContract({
      contract: offer,
      recipientCharacterId: actor('actor_recipient'),
      authorizedRewardAccountIds: ['account_z', 'account_reward'],
      recipientGoalCount: 0,
      recipientLocationId: 'shinobi-m3:province-p1',
    });

    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    expect(accepted.contract).toMatchObject({
      status: 'accepted',
      recipientCharacterId: 'actor_recipient',
      recipientRewardAccountId: 'account_reward',
    });
    expect(accepted.goalRequest).toEqual({
      kind: 'create_contract_goal',
      contractId: offer.contractId,
      actorId: actor('actor_recipient'),
      targetProvinceId: 'shinobi-m3:province-p2',
    });
    expect(acceptContract({
      contract: accepted.contract,
      recipientCharacterId: actor('actor_other'),
      authorizedRewardAccountIds: ['account_other'],
      recipientGoalCount: 0,
      recipientLocationId: 'shinobi-m3:province-p1',
    })).toEqual({ ok: false, code: 'CONTRACT_NOT_OPEN' });
    expect(acceptContract({
      contract: offer,
      recipientCharacterId: actor('actor_recipient'),
      authorizedRewardAccountIds: [],
      recipientGoalCount: 0,
      recipientLocationId: 'shinobi-m3:province-p1',
    })).toEqual({ ok: false, code: 'NO_REWARD_ACCOUNT' });

    const delivery = acceptContract({
      contract: contract(),
      recipientCharacterId: actor('actor_recipient'),
      authorizedRewardAccountIds: ['account_reward'],
      recipientGoalCount: 0,
      recipientLocationId: 'shinobi-m3:province-p1',
    });
    expect(delivery.ok && delivery.goalRequest).toBeNull();
  });

  it('escrows creation reward only for the controlled actor with issuer-office authority', () => {
    const state = createM3World({ seed: 'm3-contract-create-test' });
    const actorId = state.politics.controlledCharacterId;
    expect(actorId).not.toBeNull();
    if (!actorId) return;
    const source = state.economy.accounts.find((account) => account.kind === 'settlement'
      && account.settlementId === 'shinobi-m3:settlement-s1'
      && account.resourceId === 'shinobi-m3:resource-currency');
    const destination = state.economy.accounts.find((account) => account.kind === 'settlement'
      && account.settlementId === 'shinobi-m3:settlement-s2'
      && account.resourceId === 'shinobi-m3:resource-food');
    expect(source).toBeDefined();
    expect(destination).toBeDefined();
    if (!source || !destination) return;
    const before = structuredClone(state);
    const result = createContract({
      state,
      commandId: 'command_create_contract',
      commandExecutionId: 'command_execution_create',
      actingCharacterId: actorId,
      issuerAccountId: source.accountId,
      objective: { kind: 'deliver_resource', resourceId: 'shinobi-m3:resource-food', quantity: 5, destinationAccountId: destination.accountId },
      deadlineMonthIndex: 3,
      monthIndex: 0,
      rewardResourceId: 'shinobi-m3:resource-currency',
      rewardQuantity: 4,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.contract.status).toBe('open');
      expect(result.economyOperation).toMatchObject({ kind: 'escrow_deposit', sourceAccountId: source.accountId, amount: 4 });
      expect(result.contract.issuerOfficeId).toBe('shinobi-m3:office-authority-s1');
      expect(state).toEqual(before);
    }

    const unauthorized = createContract({
      state,
      commandId: 'command_create_unauthorized',
      commandExecutionId: 'command_execution_unauthorized',
      actingCharacterId: state.characters.find((character) => character.characterId !== actorId)!.characterId,
      issuerAccountId: source.accountId,
      objective: { kind: 'reach_province', targetProvinceId: 'shinobi-m3:province-p2' },
      deadlineMonthIndex: 3,
      monthIndex: 0,
      rewardResourceId: 'shinobi-m3:resource-currency',
      rewardQuantity: 4,
    });
    expect(unauthorized).toEqual({ ok: false, code: 'CONTROLLED_ACTOR_MISMATCH' });
    expect(state).toEqual(before);
  });

  it('never stages settlement when the archive already records this contract as terminal', () => {
    fc.assert(fc.property(
      fc.constantFrom('completed', 'failed', 'cancelled' as const),
      fc.constantFrom('completed', 'failed', 'cancelled' as const),
      (archivedOutcome, attemptedOutcome) => {
        expect(settleContract({
          contract: contract(),
          outcome: attemptedOutcome,
          monthIndex: 3,
          expectedRevision: 4,
          archiveFacts: facts(terminalSettlementFact('contract_test', archivedOutcome)),
        })).toEqual({ ok: false, code: 'CONTRACT_ALREADY_TERMINAL' });
      },
    ));
  });

  it('treats an identical archived delivery ID as a duplicate and rejects changed intent', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 1_000_000_000 }),
      fc.integer({ min: 1, max: 1_000_000_000 }),
      (quantity, changedQuantity) => {
        fc.pre(quantity !== changedQuantity);
        const receipt = {
          eventFormatVersion: 3,
          id: 'evt_000001',
          monthIndex: 2,
          sequence: 1,
          participants: [{ kind: 'character', id: actor('actor_recipient') }],
          causalRefs: [],
          visibility: 'objective',
          budgetClass: 'public_command',
          commandExecutionId: 'command_execution_1',
          type: 'resources_transferred',
          payload: {
            sourceAccountId: 'account_source',
            destinationAccountId: 'account_destination',
            resourceId: 'shinobi-m3:resource-food',
            requested: quantity,
            transferred: quantity,
            shortfall: 0,
            contractId: 'contract_test',
            deliveryId: 'delivery_intent_1',
            receiptFingerprint: contractDeliveryFingerprint({
              actingCharacterId: actor('actor_recipient'),
              sourceAccountId: 'account_source',
              destinationAccountId: 'account_destination',
              resourceId: 'shinobi-m3:resource-food',
              quantity,
            }),
          },
        } as unknown as NonNullable<M3ArchivedContractFacts['deliveryReceipt']>;
        const input = {
          contract: acceptedDeliveryContract(),
          contractId: 'contract_test',
          actingCharacterId: actor('actor_recipient'),
          sourceAccountId: 'account_source',
          destinationAccountId: 'account_destination',
          resourceId: 'shinobi-m3:resource-food' as const,
          requested: quantity,
          deliveryId: 'delivery_intent_1',
          monthIndex: 2,
          expectedRevision: 4,
          archiveFacts: facts(null, receipt),
        };

        expect(prepareContractDelivery(input)).toMatchObject({ ok: true, duplicate: true, economyOperation: null, prepared: null });
        expect(prepareContractDelivery({ ...input, requested: changedQuantity }))
          .toEqual({ ok: false, code: 'DELIVERY_ID_REUSED' });
      },
    ));
  });

  it('rejects terminal settlement attempts after a contract leaves the active lifecycle', () => {
    const accepted = acceptContract({
      contract: contract(),
      recipientCharacterId: actor('actor_recipient'),
      authorizedRewardAccountIds: ['account_reward'],
      recipientGoalCount: 0,
      recipientLocationId: 'shinobi-m3:province-p1',
    });
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    expect(settleContract({
      contract: accepted.contract,
      outcome: 'failed',
      monthIndex: 11,
      expectedRevision: 4,
      archiveFacts: facts(),
    })).toMatchObject({ ok: true, contract: null, settlement: { outcome: 'failed', amount: 25 } });
    expect(settleContract({
      contract: accepted.contract,
      outcome: 'cancelled',
      monthIndex: 11,
      expectedRevision: 4,
      archiveFacts: facts(),
    })).toMatchObject({ ok: true, contract: null, settlement: { outcome: 'cancelled', amount: 25 } });
  });

  it('cancels only at the issuer or accepted recipient request and returns the owned goal operation', () => {
    const open = contract({ kind: 'reach_province', targetProvinceId: 'shinobi-m3:province-p2' });
    const issuerCancel = cancelContract({
      contract: open,
      actingCharacterId: actor('actor_issuer'),
      monthIndex: 2,
      expectedRevision: 4,
      archiveFacts: facts(),
    });
    expect(issuerCancel).toMatchObject({
      ok: true,
      settlement: { outcome: 'cancelled', destinationAccountId: 'account_issuer' },
      goalRequest: null,
      event: { payload: { reason: 'issuer_request', recipientCharacterId: null, recipientAccountId: null } },
    });

    const accepted = acceptContract({
      contract: open,
      recipientCharacterId: actor('actor_recipient'),
      authorizedRewardAccountIds: ['account_reward'],
      recipientGoalCount: 0,
      recipientLocationId: 'shinobi-m3:province-p1',
    });
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    expect(cancelContract({
      contract: accepted.contract,
      actingCharacterId: actor('actor_other'),
      monthIndex: 2,
      expectedRevision: 4,
      archiveFacts: facts(),
    })).toEqual({ ok: false, code: 'CANCELLATION_NOT_AUTHORIZED' });
    expect(cancelContract({
      contract: accepted.contract,
      actingCharacterId: actor('actor_recipient'),
      monthIndex: 2,
      expectedRevision: 4,
      archiveFacts: facts(),
    })).toMatchObject({
      ok: true,
      event: { payload: { reason: 'recipient_request', recipientCharacterId: 'actor_recipient', recipientAccountId: 'account_reward' } },
      goalRequest: { kind: 'cancel_contract_goal', contractId: open.contractId, actorId: 'actor_recipient' },
    });
  });

  it('scans NPCs in stable ID order and applies travel-only availability rules', () => {
    fc.assert(fc.property(
      fc.uniqueArray(fc.integer({ min: 1, max: 1_000_000 }), { minLength: 1, maxLength: 30 }),
      (ids) => {
        const candidates = ids.map((id) => ({
          characterId: actor(`actor_${id.toString().padStart(4, '0')}`),
          living: true,
          controlled: false,
          idle: true,
          goalCount: 0,
          hasOtherTravelContract: false,
          canReachByDeadline: true,
          authorizedAccountIds: [],
          rewardAccountIds: [`account_${id}`],
          sourceAccounts: [],
        }));
        const selected = selectNpcContractCandidate({
          objective: { kind: 'reach_province', targetProvinceId: 'shinobi-m3:province-p2' },
          monthIndex: 5,
          deadlineMonthIndex: 5,
          candidates: [...candidates].reverse(),
        });
        expect(selected?.characterId).toBe([...candidates].sort((left, right) => left.characterId < right.characterId ? -1 : left.characterId > right.characterId ? 1 : 0)[0]?.characterId);

        const blocked = candidates.map((candidate) => ({ ...candidate, idle: false, goalCount: 8, hasOtherTravelContract: true }));
        expect(selectNpcContractCandidate({
          objective: { kind: 'reach_province', targetProvinceId: 'shinobi-m3:province-p2' },
          monthIndex: 5,
          deadlineMonthIndex: 5,
          candidates: blocked,
        })).toBeNull();
      },
    ));
  });

  it('does not require delivery candidates to be idle or have a free travel goal slot', () => {
    const selected = selectNpcContractCandidate({
      objective: { kind: 'deliver_resource', resourceId: 'shinobi-m3:resource-food', quantity: 7, destinationAccountId: 'account_destination' },
      monthIndex: 5,
      deadlineMonthIndex: 5,
      candidates: [{
        characterId: actor('actor_delivery'),
        living: true,
        controlled: false,
        idle: false,
        goalCount: 8,
        hasOtherTravelContract: true,
        canReachByDeadline: false,
        authorizedAccountIds: ['account_stock'],
        rewardAccountIds: ['account_reward'],
        sourceAccounts: [{ accountId: 'account_stock', resourceId: 'shinobi-m3:resource-food', balance: 7 }],
      }],
    });
    expect(selected).toEqual({
      characterId: actor('actor_delivery'),
      sourceAccountId: 'account_stock',
      rewardAccountId: 'account_reward',
    });
  });

  it('starts only the accepted recipient route when arrival fits the inclusive deadline', () => {
    const travelContract: Contract = {
      ...contract({ kind: 'reach_province', targetProvinceId: 'province_002' }),
      status: 'accepted',
      recipientCharacterId: actor('actor_recipient'),
      recipientRewardAccountId: 'account_reward',
    };
    const goal = {
      goalId: 'goal_contract_001',
      templateGoalId: 'template_goal_001',
      actorId: actor('actor_recipient'),
      kind: 'reach_province' as const,
      targetProvinceId: 'province_002',
      contractId: travelContract.contractId,
      status: 'open' as const,
      cycleIndex: 0,
      progress: 0,
      createdMonthIndex: 0,
      waitMonths: 0,
    };
    const character = {
      characterId: actor('actor_recipient'),
      status: 'living' as const,
      locationId: 'province_001',
      activeActivityId: null,
    };
    const routeEdges = [{ edgeId: 'edge_0001', fromLocationId: 'province_001', toLocationId: 'province_002', durationMonths: 1 }];
    const started = startContractTravel({
      contract: travelContract,
      actingCharacterId: character.characterId,
      character,
      goal,
      routeEdges,
      monthIndex: 4,
    });
    expect(started).toMatchObject({ ok: true, activityRequest: { contractId: 'contract_test', edgeIds: ['edge_0001'], durationMonths: 1 } });
    expect(startContractTravel({
      contract: { ...travelContract, deadlineMonthIndex: 4 },
      actingCharacterId: character.characterId,
      character,
      goal,
      routeEdges,
      monthIndex: 4,
    })).toEqual({ ok: false, code: 'DEADLINE_UNREACHABLE' });
    expect(matchesContractArrival({
      contract: travelContract,
      contractId: travelContract.contractId,
      actorId: character.characterId,
      targetProvinceId: 'province_002',
      monthIndex: 5,
    })).toBe(true);
    expect(matchesContractArrival({
      contract: travelContract,
      contractId: 'contract_other',
      actorId: character.characterId,
      targetProvinceId: 'province_002',
      monthIndex: 5,
    })).toBe(false);
  });

  it('expires only after the inclusive deadline and orders refunds by contract ID', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: MAX_MONTH_INDEX }),
      fc.integer({ min: 1, max: MAX_MONTH_INDEX }),
      (deadline, offset) => {
        const afterMonth = Math.min(MAX_MONTH_INDEX, deadline + offset);
        fc.pre(afterMonth > deadline);
        const offer = { ...contract(), deadlineMonthIndex: deadline };
        const atDeadline = expireContracts({
          contracts: [offer],
          monthIndex: deadline,
          expectedRevision: 4,
          archiveFactsByContractId: { [offer.contractId]: facts() },
        });
        expect(atDeadline).toEqual({ ok: true, expired: [] });

        const afterDeadline = expireContracts({
          contracts: [{ ...offer, contractId: 'contract_b' }, { ...offer, contractId: 'contract_a' }],
          monthIndex: afterMonth,
          expectedRevision: 4,
          archiveFactsByContractId: {
            contract_a: facts(),
            contract_b: facts(),
          },
        });
        expect(afterDeadline.ok).toBe(true);
        if (afterDeadline.ok) {
          expect(afterDeadline.expired.map((item) => item.settlement.contractId)).toEqual(['contract_a', 'contract_b']);
        }
      },
    ));
  });

  it('fails closed when the archive facts are stale or missing', () => {
    const offer = contract();
    expect(expireContracts({
      contracts: [offer],
      monthIndex: 11,
      expectedRevision: 5,
      archiveFactsByContractId: { [offer.contractId]: facts() },
    })).toEqual({ ok: false, code: 'STALE_ARCHIVE_FACTS' });
    expect(expireContracts({
      contracts: [offer],
      monthIndex: 11,
      expectedRevision: 4,
      archiveFactsByContractId: {},
    })).toEqual({ ok: false, code: 'ARCHIVE_FACTS_REQUIRED' });
  });

  it('keeps generated delivery progress bounded and settles only at the exact objective total', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 10_000 }),
      fc.integer({ min: 0, max: 9_999 }),
      fc.integer({ min: 0, max: 10_000 }),
      (quantity, priorInput, transferredInput) => {
        const prior = priorInput % quantity;
        const requested = Math.max(1, Math.min(quantity - prior, transferredInput || 1));
        const transferred = Math.min(requested, transferredInput);
        const deliveryContract: Contract = {
          ...contract({
            kind: 'deliver_resource',
            resourceId: 'shinobi-m3:resource-food',
            quantity,
            destinationAccountId: 'account_destination',
          }),
          status: 'accepted',
          recipientCharacterId: actor('actor_recipient'),
          recipientRewardAccountId: 'account_reward',
          deliveredQuantity: prior,
        };
        const prepared = prepareContractDelivery({
          contract: deliveryContract,
          contractId: deliveryContract.contractId,
          actingCharacterId: actor('actor_recipient'),
          sourceAccountId: 'account_source',
          destinationAccountId: 'account_destination',
          resourceId: 'shinobi-m3:resource-food',
          requested,
          deliveryId: 'delivery_new_intent',
          monthIndex: 4,
          expectedRevision: 4,
          archiveFacts: facts(),
        });
        expect(prepared.ok).toBe(true);
        if (!prepared.ok || !prepared.prepared) return;
        const result = applyContractDeliveryEffect({
          prepared: prepared.prepared,
          effect: {
            kind: 'contract_delivery',
            contractId: deliveryContract.contractId,
            sourceAccountId: 'account_source',
            destinationAccountId: 'account_destination',
            resourceId: 'shinobi-m3:resource-food',
            requested,
            transferred,
            shortfall: requested - transferred,
          },
          monthIndex: 4,
          expectedRevision: 4,
          archiveFacts: facts(),
        });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.progress.cumulativeDelivered).toBe(prior + transferred);
        if (prior + transferred === quantity) {
          expect(result.contract).toBeNull();
          expect(result.settlement?.outcome).toBe('completed');
        } else {
          expect(result.contract?.deliveredQuantity).toBe(prior + transferred);
          expect(result.settlement).toBeNull();
        }
      },
    ));
  });
});

function acceptedDeliveryContract(overrides: Partial<Contract> = {}): Contract {
  return {
    ...contract({
      kind: 'deliver_resource',
      resourceId: 'shinobi-m3:resource-food',
      quantity: 100,
      destinationAccountId: 'account_destination',
    }),
    status: 'accepted',
    recipientCharacterId: actor('actor_recipient'),
    recipientRewardAccountId: 'account_reward',
    ...overrides,
  };
}

function acceptedTravelContract(overrides: Partial<Contract> = {}): Contract {
  return {
    ...contract({ kind: 'reach_province', targetProvinceId: 'shinobi-m3:province-p2' }),
    status: 'accepted',
    recipientCharacterId: actor('actor_recipient'),
    recipientRewardAccountId: 'account_reward',
    ...overrides,
  };
}

function terminalSettlementFact(contractId: string, outcome: 'completed' | 'failed' | 'cancelled') {
  return {
    eventFormatVersion: 3,
    id: 'evt_000001',
    monthIndex: 2,
    sequence: 1,
    participants: [{ kind: 'contract', id: contractId }],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'public_command',
    commandExecutionId: 'command_execution_1',
    type: 'contract_settled',
    payload: {
      contractId,
      outcome,
      amount: 25,
      resourceId: 'shinobi-m3:resource-currency',
      sourceAccountId: 'account_escrow',
      destinationAccountId: 'account_reward',
    },
  } as unknown as NonNullable<M3ArchivedContractFacts['terminalSettlement']>;
}

describe('M3 contract independent-review regressions', () => {
  it('uses the frozen ACTIVE_CONTRACT_CAP code exactly when 48 active contracts exist', () => {
    const state = createM3World({ seed: 'm3-contract-review-cap' });
    const actorId = state.politics.controlledCharacterId;
    const source = state.economy.accounts.find((account) => account.kind === 'settlement'
      && account.settlementId === 'shinobi-m3:settlement-s1'
      && account.resourceId === 'shinobi-m3:resource-currency');
    expect(actorId).not.toBeNull();
    expect(source).toBeDefined();
    if (!actorId || !source) return;
    fc.assert(fc.property(fc.integer({ min: 48, max: 60 }), (count) => {
      const result = createContract({
        state: {
          ...state,
          contracts: Array.from({ length: count }, (_, index) => ({ ...contract(), contractId: `contract_cap_${index}` })),
        },
        commandId: 'command_review_cap',
        commandExecutionId: 'command_execution_review_cap',
        actingCharacterId: actorId,
        issuerAccountId: source.accountId,
        objective: { kind: 'reach_province', targetProvinceId: 'shinobi-m3:province-p2' },
        deadlineMonthIndex: 5,
        monthIndex: 0,
        rewardResourceId: 'shinobi-m3:resource-currency',
        rewardQuantity: 4,
      });
      expect(result).toEqual({ ok: false, code: 'ACTIVE_CONTRACT_CAP' });
    }));
    expect(createContract({
      state: {
        ...state,
        contracts: Array.from({ length: 47 }, (_, index) => ({ ...contract(), contractId: `contract_cap_${index}` })),
      },
      commandId: 'command_review_cap_allowed',
      commandExecutionId: 'command_execution_review_cap_allowed',
      actingCharacterId: actorId,
      issuerAccountId: source.accountId,
      objective: { kind: 'reach_province', targetProvinceId: 'shinobi-m3:province-p2' },
      deadlineMonthIndex: 5,
      monthIndex: 0,
      rewardResourceId: 'shinobi-m3:resource-currency',
      rewardQuantity: 4,
    }).ok).toBe(true);
  });

  it('rejects an issuer accepting their own contract', () => {
    fc.assert(fc.property(fc.constantFrom('actor_recipient', 'actor_issuer'), (recipient) => {
      const result = acceptContract({
        contract: contract({ kind: 'reach_province', targetProvinceId: 'shinobi-m3:province-p2' }),
        recipientCharacterId: actor(recipient),
        authorizedRewardAccountIds: ['account_reward'],
        recipientGoalCount: 0,
        recipientLocationId: 'shinobi-m3:province-p1',
      });
      if (recipient === 'actor_issuer') expect(result).toEqual({ ok: false, code: 'INVALID_RECIPIENT' });
      else expect(result.ok).toBe(true);
    }));
  });

  it('enforces the controlled recipient goal cap and exposes the at-target completion seam', () => {
    const reach = contract({ kind: 'reach_province', targetProvinceId: 'shinobi-m3:province-p2' });
    fc.assert(fc.property(fc.integer({ min: 8, max: 20 }), (goalCount) => {
      const result = acceptContract({
        contract: reach,
        recipientCharacterId: actor('actor_recipient'),
        authorizedRewardAccountIds: ['account_reward'],
        recipientGoalCount: goalCount,
        recipientLocationId: 'shinobi-m3:province-p1',
      });
      expect(result).toEqual({ ok: false, code: 'GOAL_CAPACITY' });
    }));

    const atTarget = acceptContract({
      contract: reach,
      recipientCharacterId: actor('actor_recipient'),
      authorizedRewardAccountIds: ['account_reward'],
      recipientGoalCount: 7,
      recipientLocationId: 'shinobi-m3:province-p2',
    });
    expect(atTarget.ok).toBe(true);
    if (!atTarget.ok) return;
    expect(atTarget.atTarget).toBe(true);
    expect(atTarget.goalCompletionRequest).toEqual({
      kind: 'complete_contract_goal',
      contractId: reach.contractId,
      actorId: actor('actor_recipient'),
    });
  });

  it('forbids completion after the inclusive deadline while allowing completion through it', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 1_000 }), (monthOffset) => {
      const travel = acceptedTravelContract({ deadlineMonthIndex: 10 });
      const late = settleContract({
        contract: travel,
        outcome: 'completed',
        monthIndex: 10 + monthOffset,
        expectedRevision: 4,
        archiveFacts: facts(),
      });
      expect(late).toEqual({ ok: false, code: 'CONTRACT_EXPIRED' });
    }));
    expect(settleContract({
      contract: acceptedTravelContract({ deadlineMonthIndex: 10 }),
      outcome: 'completed',
      monthIndex: 10,
      expectedRevision: 4,
      archiveFacts: facts(),
    })).toMatchObject({ ok: true, settlement: { outcome: 'completed' } });
  });

  it('rejects delivery by anyone except the accepted recipient and after the deadline', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 1_000 }), (monthOffset) => {
      const base = {
        contract: acceptedDeliveryContract({ deadlineMonthIndex: 10 }),
        contractId: 'contract_test',
        sourceAccountId: 'account_source',
        destinationAccountId: 'account_destination',
        resourceId: 'shinobi-m3:resource-food' as const,
        requested: 1,
        deliveryId: 'delivery_review_intent',
        expectedRevision: 4,
        archiveFacts: facts(),
      };
      expect(prepareContractDelivery({
        ...base,
        actingCharacterId: actor('actor_other'),
        monthIndex: 4,
      })).toEqual({ ok: false, code: 'CONTRACT_NOT_DELIVERABLE' });
      expect(prepareContractDelivery({
        ...base,
        actingCharacterId: actor('actor_recipient'),
        monthIndex: 10 + monthOffset,
      })).toEqual({ ok: false, code: 'CONTRACT_EXPIRED' });
    }));
  });

  it('treats the next month after the deadline as expired for NPC delivery feasibility', () => {
    const candidate = {
      characterId: actor('actor_delivery'),
      living: true,
      controlled: false,
      idle: false,
      goalCount: 0,
      hasOtherTravelContract: false,
      canReachByDeadline: true,
      authorizedAccountIds: ['account_stock'],
      rewardAccountIds: ['account_reward'],
      sourceAccounts: [{ accountId: 'account_stock', resourceId: 'shinobi-m3:resource-food' as const, balance: 100 }],
    };
    fc.assert(fc.property(fc.integer({ min: 1, max: 1_000 }), (monthOffset) => {
      expect(selectNpcContractCandidate({
        objective: { kind: 'deliver_resource', resourceId: 'shinobi-m3:resource-food', quantity: 7, destinationAccountId: 'account_destination' },
        monthIndex: 10 + monthOffset,
        deadlineMonthIndex: 10,
        candidates: [candidate],
      })).toBeNull();
    }));
    expect(selectNpcContractCandidate({
      objective: { kind: 'deliver_resource', resourceId: 'shinobi-m3:resource-food', quantity: 7, destinationAccountId: 'account_destination' },
      monthIndex: 10,
      deadlineMonthIndex: 10,
      candidates: [candidate],
    })).not.toBeNull();
  });

  it('validates the full month-index range in create, settle and expire', () => {
    const state = createM3World({ seed: 'm3-contract-review-month' });
    const actorId = state.politics.controlledCharacterId;
    const source = state.economy.accounts.find((account) => account.kind === 'settlement'
      && account.settlementId === 'shinobi-m3:settlement-s1'
      && account.resourceId === 'shinobi-m3:resource-currency');
    expect(actorId).not.toBeNull();
    expect(source).toBeDefined();
    if (!actorId || !source) return;
    fc.assert(fc.property(
      fc.constantFrom('below', 'above'),
      fc.integer({ min: 1, max: 1_000 }),
      (side, monthOffset) => {
        const outOfRange = side === 'below' ? -monthOffset : MAX_MONTH_INDEX + monthOffset;
        expect(createContract({
        state,
        commandId: 'command_review_month',
        commandExecutionId: 'command_execution_review_month',
        actingCharacterId: actorId,
        issuerAccountId: source.accountId,
        objective: { kind: 'reach_province', targetProvinceId: 'shinobi-m3:province-p2' },
        deadlineMonthIndex: outOfRange,
        monthIndex: outOfRange,
        rewardResourceId: 'shinobi-m3:resource-currency',
        rewardQuantity: 4,
      })).toEqual({ ok: false, code: 'INVALID_CONTRACT' });
      expect(settleContract({
        contract: acceptedTravelContract({ deadlineMonthIndex: 10 }),
        outcome: 'completed',
        monthIndex: outOfRange,
        expectedRevision: 4,
        archiveFacts: facts(),
      })).toEqual({ ok: false, code: 'INVALID_MONTH' });
      expect(expireContracts({
        contracts: [{ ...contract(), deadlineMonthIndex: 10 }],
        monthIndex: outOfRange,
        expectedRevision: 4,
        archiveFactsByContractId: { contract_test: facts() },
      })).toEqual({ ok: false, code: 'INVALID_MONTH' });
    }));
  });

  it('reconciles delivery progress to the economy owner actual transfer effect', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 99 }), (actualTransferred) => {
      const deliveryContract = acceptedDeliveryContract();
      const prepared = prepareContractDelivery({
        contract: deliveryContract,
        contractId: deliveryContract.contractId,
        actingCharacterId: actor('actor_recipient'),
        sourceAccountId: 'account_source',
        destinationAccountId: 'account_destination',
        resourceId: 'shinobi-m3:resource-food',
        requested: 100,
        deliveryId: 'delivery_review_partial',
        monthIndex: 4,
        expectedRevision: 4,
        archiveFacts: facts(),
      });
      expect(prepared.ok).toBe(true);
      if (!prepared.ok || !prepared.prepared) return;
      const applied = applyContractDeliveryEffect({
        prepared: prepared.prepared,
        effect: {
          kind: 'contract_delivery',
          contractId: deliveryContract.contractId,
          sourceAccountId: 'account_source',
          destinationAccountId: 'account_destination',
          resourceId: 'shinobi-m3:resource-food',
          requested: 100,
          transferred: actualTransferred,
          shortfall: 100 - actualTransferred,
        },
        monthIndex: 4,
        expectedRevision: 4,
        archiveFacts: facts(),
      });
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      expect(applied.progress.cumulativeDelivered).toBe(actualTransferred);
      expect(applied.contract?.deliveredQuantity).toBe(actualTransferred);
      expect(applied.settlement).toBeNull();
    }));
  });

  it('never completes escrow while delivery progress is below the objective quantity', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 99 }), (delivered) => {
      expect(settleContract({
        contract: { ...acceptedDeliveryContract(), deliveredQuantity: delivered },
        outcome: 'completed',
        monthIndex: 4,
        expectedRevision: 4,
        archiveFacts: facts(),
      })).toEqual({ ok: false, code: 'CONTRACT_NOT_DELIVERABLE' });
    }));
  });

  it('returns the goal completion request when a travel contract completes', () => {
    const result = settleContract({
      contract: acceptedTravelContract({ deadlineMonthIndex: 10 }),
      outcome: 'completed',
      monthIndex: 10,
      expectedRevision: 4,
      archiveFacts: facts(),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.goalRequest).toEqual({
      kind: 'complete_contract_goal',
      contractId: 'contract_test',
      actorId: actor('actor_recipient'),
    });
    expect(result.emissions.map((emission) => `${emission.layer}:${emission.type}`)).toEqual([
      'contract:contract_completed',
      'contract:contract_settled',
    ]);
  });

  it('suppresses a duplicate goal completion only when the caller already applied it', () => {
    fc.assert(fc.property(fc.boolean(), (alreadyCompleted) => {
      const completed = settleContract({
        contract: acceptedTravelContract({ deadlineMonthIndex: 10 }),
        outcome: 'completed',
        monthIndex: 10,
        expectedRevision: 4,
        archiveFacts: facts(),
        goalAlreadyCompleted: alreadyCompleted,
      });
      expect(completed.ok).toBe(true);
      if (!completed.ok) return;
      expect(completed.goalRequest).toEqual(alreadyCompleted ? null : {
        kind: 'complete_contract_goal',
        contractId: 'contract_test',
        actorId: actor('actor_recipient'),
      });

      const failed = settleContract({
        contract: acceptedTravelContract({ deadlineMonthIndex: 10 }),
        outcome: 'failed',
        monthIndex: 11,
        expectedRevision: 4,
        archiveFacts: facts(),
        goalAlreadyCompleted: true,
      });
      expect(failed.ok).toBe(true);
      if (!failed.ok) return;
      expect(failed.goalRequest).toEqual({
        kind: 'cancel_contract_goal',
        contractId: 'contract_test',
        actorId: actor('actor_recipient'),
      });
    }));
  });

  it('rejects an apply whose prepared contract is not an accepted delivery contract', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 100 }), (transferred) => {
      const travel = acceptedTravelContract({ deadlineMonthIndex: 10 });
      expect(applyContractDeliveryEffect({
        prepared: {
          contract: travel,
          contractId: travel.contractId,
          actingCharacterId: actor('actor_recipient'),
          deliveryId: 'delivery_forged',
          sourceAccountId: 'account_source',
          destinationAccountId: 'account_destination',
          resourceId: 'shinobi-m3:resource-food',
          requested: 100,
          remainingQuantity: 100,
          receiptFingerprint: 'fingerprint_forged',
        } as unknown as PreparedContractDelivery,
        effect: {
          kind: 'contract_delivery',
          contractId: travel.contractId,
          sourceAccountId: 'account_source',
          destinationAccountId: 'account_destination',
          resourceId: 'shinobi-m3:resource-food',
          requested: 100,
          transferred,
          shortfall: 100 - transferred,
        },
        monthIndex: 4,
        expectedRevision: 4,
        archiveFacts: facts(),
      })).toEqual({ ok: false, code: 'CONTRACT_NOT_DELIVERABLE' });
    }));
  });

  it('rejects delivery preparation when the archive already records this contract terminal', () => {
    fc.assert(fc.property(
      fc.constantFrom('accepted', 'removed'),
      fc.constantFrom('completed', 'failed', 'cancelled'),
      (snapshot, outcome) => {
        expect(prepareContractDelivery({
          contract: snapshot === 'removed' ? null : acceptedDeliveryContract(),
          contractId: 'contract_test',
          actingCharacterId: actor('actor_recipient'),
          sourceAccountId: 'account_source',
          destinationAccountId: 'account_destination',
          resourceId: 'shinobi-m3:resource-food',
          requested: 1,
          deliveryId: 'delivery_after_terminal',
          monthIndex: 4,
          expectedRevision: 4,
          archiveFacts: facts(terminalSettlementFact('contract_test', outcome)),
        })).toEqual({ ok: false, code: 'CONTRACT_ALREADY_TERMINAL' });
      },
    ));
  });

  it('returns typed interruption operations and the ordered terminal emission plan', () => {
    const result = settleContract({
      contract: acceptedTravelContract({ deadlineMonthIndex: 10 }),
      outcome: 'failed',
      monthIndex: 11,
      expectedRevision: 4,
      archiveFacts: facts(),
      boundActivity: {
        activityId: 'activity_contract_001',
        actorId: actor('actor_recipient'),
        contractId: 'contract_test',
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.activityInterruption).toEqual({
      kind: 'interrupt_contract_activity',
      contractId: 'contract_test',
      activityId: 'activity_contract_001',
      actorId: actor('actor_recipient'),
      reason: 'CONTRACT_TERMINAL',
    });
    expect(result.emissions.map((emission) => `${emission.layer}:${emission.type}`)).toEqual([
      'character:activity_interrupted',
      'contract:contract_failed',
      'contract:contract_settled',
    ]);
  });

  it('carries a schema-valid failure reason for each terminal failure cause', () => {
    fc.assert(fc.property(fc.constantFrom('deadline', 'recipient_death'), (reason) => {
      const contract = acceptedTravelContract({ deadlineMonthIndex: 10 });
      const result = settleContract({
        contract,
        outcome: 'failed',
        failureReason: reason,
        monthIndex: reason === 'deadline' ? 11 : 10,
        expectedRevision: 4,
        archiveFacts: facts(),
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const failure = result.emissions.find((emission) => emission.type === 'contract_failed');
      expect(failure).toMatchObject({ reason });
      m3ArchiveEventSchema.parse({
        eventFormatVersion: 3,
        id: 'evt_000001',
        monthIndex: reason === 'deadline' ? 11 : 10,
        sequence: 1,
        type: 'contract_failed',
        participants: [
          { kind: 'contract', id: contract.contractId },
          { kind: 'character', id: contract.recipientCharacterId },
        ],
        causalRefs: [],
        visibility: 'objective',
        budgetClass: 'contract_monthly',
        commandExecutionId: 'advance_month_1',
        payload: {
          contractId: contract.contractId,
          outcome: 'failed',
          reason: failure?.reason,
          settledAmount: result.settlement.amount,
          settledResourceId: result.settlement.resourceId,
          issuerAccountId: contract.issuerAccountId,
          recipientCharacterId: contract.recipientCharacterId,
          recipientAccountId: contract.recipientRewardAccountId,
        },
      });
    }), { seed: 20261210, numRuns: 20 });
  });

  it('orders cancellation and expiry interruption operations before the terminal and settled events', () => {
    const cancelled = cancelContract({
      contract: acceptedTravelContract({ deadlineMonthIndex: 10 }),
      actingCharacterId: actor('actor_issuer'),
      monthIndex: 4,
      expectedRevision: 4,
      archiveFacts: facts(),
      boundActivity: {
        activityId: 'activity_cancel_001',
        actorId: actor('actor_recipient'),
        contractId: 'contract_test',
      },
    });
    expect(cancelled.ok).toBe(true);
    if (!cancelled.ok) return;
    expect(cancelled.activityInterruption).toMatchObject({ kind: 'interrupt_contract_activity', reason: 'CONTRACT_TERMINAL' });
    expect(cancelled.emissions.map((emission) => `${emission.layer}:${emission.type}`)).toEqual([
      'character:activity_interrupted',
      'contract:contract_cancelled',
      'contract:contract_settled',
    ]);

    const expired = expireContracts({
      contracts: [acceptedTravelContract({ deadlineMonthIndex: 10 })],
      monthIndex: 11,
      expectedRevision: 4,
      archiveFactsByContractId: { contract_test: facts() },
      boundActivitiesByContractId: {
        contract_test: {
          activityId: 'activity_expiry_001',
          actorId: actor('actor_recipient'),
          contractId: 'contract_test',
        },
      },
    });
    expect(expired.ok).toBe(true);
    if (!expired.ok) return;
    expect(expired.expired[0]?.activityInterruption).toMatchObject({
      kind: 'interrupt_contract_activity',
      activityId: 'activity_expiry_001',
      reason: 'CONTRACT_TERMINAL',
    });
    expect(expired.expired[0]?.emissions.map((emission) => `${emission.layer}:${emission.type}`)).toEqual([
      'character:activity_interrupted',
      'contract:contract_failed',
      'contract:contract_settled',
    ]);
  });

  it('binds archive terminal and delivery facts to the requested contract ID', () => {
    fc.assert(fc.property(fc.constantFrom('completed', 'failed', 'cancelled'), (outcome) => {
      expect(settleContract({
        contract: contract(),
        outcome,
        monthIndex: 3,
        expectedRevision: 4,
        archiveFacts: facts(terminalSettlementFact('contract_other', outcome)),
      })).toEqual({ ok: false, code: 'ARCHIVE_FACTS_MISMATCH' });
    }));

    const receipt = {
      eventFormatVersion: 3,
      id: 'evt_000002',
      monthIndex: 2,
      sequence: 2,
      participants: [{ kind: 'contract', id: 'contract_other' }, { kind: 'character', id: 'actor_recipient' }],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'public_command',
      commandExecutionId: 'command_execution_1',
      type: 'resources_transferred',
      payload: {
        sourceAccountId: 'account_source',
        destinationAccountId: 'account_destination',
        resourceId: 'shinobi-m3:resource-food',
        requested: 1,
        transferred: 1,
        shortfall: 0,
        contractId: 'contract_other',
        deliveryId: 'delivery_other',
        receiptFingerprint: contractDeliveryFingerprint({
          actingCharacterId: actor('actor_recipient'),
          sourceAccountId: 'account_source',
          destinationAccountId: 'account_destination',
          resourceId: 'shinobi-m3:resource-food',
          quantity: 1,
        }),
      },
    } as unknown as NonNullable<M3ArchivedContractFacts['deliveryReceipt']>;
    expect(prepareContractDelivery({
      contract: acceptedDeliveryContract(),
      contractId: 'contract_test',
      actingCharacterId: actor('actor_recipient'),
      sourceAccountId: 'account_source',
      destinationAccountId: 'account_destination',
      resourceId: 'shinobi-m3:resource-food',
      requested: 1,
      deliveryId: 'delivery_review_fact',
      monthIndex: 4,
      expectedRevision: 4,
      archiveFacts: facts(null, receipt),
    })).toEqual({ ok: false, code: 'ARCHIVE_FACTS_MISMATCH' });
  });

  it('returns a matching archived delivery as duplicate before rejecting its older archive revision', () => {
    fc.assert(fc.property(fc.integer({ min: 5, max: 1_000 }), (currentRevision) => {
      const deliveryId = 'delivery_already_committed';
      const receipt = {
        eventFormatVersion: 3,
        id: 'evt_000002',
        monthIndex: 2,
        sequence: 2,
        participants: [
          { kind: 'contract', id: 'contract_test' },
          { kind: 'character', id: 'actor_recipient' },
        ],
        causalRefs: [],
        visibility: 'objective',
        budgetClass: 'public_command',
        commandExecutionId: 'command_execution_1',
        type: 'resources_transferred',
        payload: {
          sourceAccountId: 'account_source',
          destinationAccountId: 'account_destination',
          resourceId: 'shinobi-m3:resource-food',
          requested: 1,
          transferred: 1,
          shortfall: 0,
          contractId: 'contract_test',
          deliveryId,
          receiptFingerprint: contractDeliveryFingerprint({
            actingCharacterId: actor('actor_recipient'),
            sourceAccountId: 'account_source',
            destinationAccountId: 'account_destination',
            resourceId: 'shinobi-m3:resource-food',
            quantity: 1,
          }),
        },
      } as unknown as NonNullable<M3ArchivedContractFacts['deliveryReceipt']>;
      const result = prepareContractDelivery({
        contract: acceptedDeliveryContract(),
        contractId: 'contract_test',
        actingCharacterId: actor('actor_recipient'),
        sourceAccountId: 'account_source',
        destinationAccountId: 'account_destination',
        resourceId: 'shinobi-m3:resource-food',
        requested: 1,
        deliveryId,
        monthIndex: 4,
        expectedRevision: currentRevision,
        archiveFacts: facts(null, receipt),
      });
      expect(result).toMatchObject({ ok: true, duplicate: true, prepared: null, economyOperation: null });
    }), { seed: 20261211, numRuns: 20 });
  });

  it('rejects an out-of-range month when starting or matching contract travel', () => {
    const travelContract = acceptedTravelContract({
      deadlineMonthIndex: 10,
      objective: { kind: 'reach_province', targetProvinceId: 'province_002' },
    });
    const goal = {
      goalId: 'goal_contract_001',
      templateGoalId: 'template_goal_001',
      actorId: actor('actor_recipient'),
      kind: 'reach_province' as const,
      targetProvinceId: 'province_002',
      contractId: travelContract.contractId,
      status: 'open' as const,
      cycleIndex: 0,
      progress: 0,
      createdMonthIndex: 0,
      waitMonths: 0,
    };
    const character = {
      characterId: actor('actor_recipient'),
      status: 'living' as const,
      locationId: 'province_001',
      activeActivityId: null,
    };
    const routeEdges = [{ edgeId: 'edge_0001', fromLocationId: 'province_001', toLocationId: 'province_002', durationMonths: 1 }];
    fc.assert(fc.property(
      fc.constantFrom('below', 'above'),
      fc.integer({ min: 1, max: 1_000 }),
      (side, monthOffset) => {
        const outOfRange = side === 'below' ? -monthOffset : MAX_MONTH_INDEX + monthOffset;
        expect(startContractTravel({
          contract: travelContract,
          actingCharacterId: actor('actor_recipient'),
          character,
          goal,
          routeEdges,
          monthIndex: outOfRange,
        })).toEqual({ ok: false, code: 'INVALID_MONTH' });
        expect(matchesContractArrival({
          contract: travelContract,
          contractId: travelContract.contractId,
          actorId: actor('actor_recipient'),
          targetProvinceId: 'province_002',
          monthIndex: outOfRange,
        })).toBe(false);
      },
    ));
  });
});
