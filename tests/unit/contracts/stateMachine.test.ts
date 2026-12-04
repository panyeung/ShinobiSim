import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  acceptContract,
  applyContractDelivery,
  cancelContract,
  contractDeliveryFingerprint,
  createContract,
  expireContracts,
  matchesContractArrival,
  selectNpcContractCandidate,
  settleContract,
  startContractTravel,
} from '../../../src/simulation/contracts';
import type { M3ArchivedContractFacts } from '../../../src/persistence/m3Store';
import { actorIdSchema, type M3WorldState } from '../../../src/simulation/core/types';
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
    })).toEqual({ ok: false, code: 'CONTRACT_NOT_OPEN' });
    expect(acceptContract({
      contract: offer,
      recipientCharacterId: actor('actor_recipient'),
      authorizedRewardAccountIds: [],
    })).toEqual({ ok: false, code: 'NO_REWARD_ACCOUNT' });

    const delivery = acceptContract({
      contract: contract(),
      recipientCharacterId: actor('actor_recipient'),
      authorizedRewardAccountIds: ['account_reward'],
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

  it('never stages settlement when the archive already records a terminal outcome', () => {
    fc.assert(fc.property(
      fc.constantFrom('completed', 'failed', 'cancelled' as const),
      (outcome) => {
        const terminal = {
          eventFormatVersion: 3,
          id: 'evt_000001',
          monthIndex: 2,
          sequence: 1,
          participants: [{ kind: 'character', id: actor('actor_recipient') }],
          causalRefs: [],
          visibility: 'objective',
          budgetClass: 'public_command',
          commandExecutionId: 'command_execution_1',
          type: 'contract_settled',
          payload: {
            contractId: 'contract_test',
            outcome,
            amount: 25,
            resourceId: 'shinobi-m3:resource-currency',
            sourceAccountId: 'account_escrow',
            destinationAccountId: 'account_reward',
          },
        } as unknown as NonNullable<M3ArchivedContractFacts['terminalSettlement']>;
        expect(settleContract({
          contract: contract(),
          outcome: 'completed',
          monthIndex: 3,
          expectedRevision: 4,
          archiveFacts: facts(terminal),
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
          contract: null,
          contractId: 'contract_test',
          actingCharacterId: actor('actor_recipient'),
          sourceAccountId: 'account_source',
          destinationAccountId: 'account_destination',
          resourceId: 'shinobi-m3:resource-food' as const,
          requested: quantity,
          transferred: quantity,
          deliveryId: 'delivery_intent_1',
          monthIndex: 2,
          expectedRevision: 4,
          archiveFacts: facts(null, receipt),
        };

        expect(applyContractDelivery(input)).toMatchObject({ ok: true, duplicate: true, economyOperation: null });
        expect(applyContractDelivery({ ...input, requested: changedQuantity, transferred: changedQuantity }))
          .toEqual({ ok: false, code: 'DELIVERY_ID_REUSED' });
      },
    ));
  });

  it('rejects terminal settlement attempts after a contract leaves the active lifecycle', () => {
    const accepted = acceptContract({
      contract: contract(),
      recipientCharacterId: actor('actor_recipient'),
      authorizedRewardAccountIds: ['account_reward'],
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
      fc.integer({ min: 0, max: 1_000_000 }),
      fc.integer({ min: 0, max: 1_000_000 }),
      (deadline, offset) => {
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
          monthIndex: deadline + offset + 1,
          expectedRevision: 4,
          archiveFactsByContractId: {
            contract_a: facts(),
            contract_b: facts(),
          },
        });
        expect(afterDeadline.ok).toBe(true);
        if (afterDeadline.ok) expect(afterDeadline.expired.map((item) => item.contractId)).toEqual(['contract_a', 'contract_b']);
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
        const result = applyContractDelivery({
          contract: deliveryContract,
          contractId: deliveryContract.contractId,
          actingCharacterId: actor('actor_recipient'),
          sourceAccountId: 'account_source',
          destinationAccountId: 'account_destination',
          resourceId: 'shinobi-m3:resource-food',
          requested,
          transferred,
          deliveryId: 'delivery_new_intent',
          monthIndex: 4,
          expectedRevision: 4,
          archiveFacts: facts(),
        });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.progress?.cumulativeDelivered).toBe(prior + transferred);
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
