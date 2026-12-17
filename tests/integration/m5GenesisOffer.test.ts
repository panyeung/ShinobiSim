import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  executeM5Command,
  type M5ArchiveBudgetContext,
} from '../../src/simulation/core/m5Engine';
import {
  M5_OFFICE_PROVINCE_BY_ID,
  createM5WorldStateSchema,
  hashM5WorldState,
} from '../../src/simulation/core/m5State';
import { createM5World } from '../../src/simulation/core/m5WorldCreation';
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import { m5CommandResultSchema } from '../../src/simulation/core/m5Commands';
import {
  M5_PROFESSION_IDS,
  type M5ArchiveEvent,
  type M5WorldState,
} from '../../src/simulation/core/m5Types';
import { compareStableIds, deriveStableId } from '../../src/simulation/core/ids';
import { createM4World } from '../../src/persistence/m4Migration';
import { migrateM4WorldToM5, migrateM3WorldToM5 } from '../../src/persistence/m5Migration';
import { createM4Registry } from '../../src/simulation/core/m4Content';
import { createM3World } from '../../src/simulation/core/state';
import { createM3MapRegistry } from '../../src/simulation/core/registry';

const REGISTRY = createM5ContentRegistry();
const SCHEMA = createM5WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);
const CURRENCY_RESOURCE_ID = 'shinobi-m3:resource-currency';
const INITIAL_CURRENCY_TOTAL = REGISTRY.m3Map().settlements.reduce((sum, settlement) =>
  sum + (settlement.economy.find((resource) => resource.resourceId === CURRENCY_RESOURCE_ID)?.initialBalance ?? 0), 0);
const SEED_ARBITRARY = fc.string({ minLength: 1, maxLength: 32 }).filter((seed) => seed.trim().length > 0);
const PROFESSION_ARBITRARY = fc.constantFrom<string | null>(null, ...M5_PROFESSION_IDS);

function currentArchive(state: M5WorldState): M5ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m5-month|${state.worldId}|${monthIndex}`);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const groups = new Map<string, M5ArchiveEvent[]>();
  for (const event of current) {
    const candidate = event as { budgetClass?: string; commandExecutionId?: string | null };
    if (!candidate.budgetClass || !candidate.commandExecutionId) continue;
    const list = groups.get(candidate.commandExecutionId) ?? [];
    list.push(event);
    groups.set(candidate.commandExecutionId, list);
  }
  const emissions: M5ArchiveBudgetContext['budget']['emissions'][number][] = current.flatMap((event) => {
    const candidate = event as {
      budgetClass?: M5ArchiveBudgetContext['budget']['emissions'][number]['budgetClass'] & string;
      commandExecutionId?: string | null;
      type: string;
      payload?: Record<string, unknown>;
    };
    if (!candidate.budgetClass || candidate.commandExecutionId === undefined) return [];
    const budgetClass = candidate.budgetClass;
    const commandExecutionId = candidate.commandExecutionId;
    let source: M5ArchiveBudgetContext['budget']['emissions'][number]['source'];
    if (commandExecutionId === null) {
      source = budgetClass === 'initialization' ? 'initialization' : 'migration';
    } else if (commandExecutionId === monthlyId) {
      source = 'advance';
    } else {
      const group = groups.get(commandExecutionId) ?? [];
      if (group.some((item) => item.type === 'combat_encounter_started')) source = 'combat_command';
      else if (budgetClass === 'player_action') source = 'player_action_command';
      else if (budgetClass === 'sandbox') source = 'sandbox_command';
      else if (budgetClass === 'captivity') source = 'captivity_command';
      else source = 'ordinary_command';
    }
    const payload = candidate.payload ?? {};
    const contractId = budgetClass === 'contract_monthly'
      ? (typeof payload.contractId === 'string' ? payload.contractId : null)
      : null;
    const settlementId = budgetClass === 'economy_monthly' && candidate.type === 'settlement_month_settled'
      ? String(payload.settlementId)
      : null;
    return [{ budgetClass, source, commandExecutionId, contractId, settlementId }];
  });
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    budget: {
      monthIndex,
      targetMonthStatus: 'current',
      unclassifiedLegacyEvents: 0,
      emissions,
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length,
      retainedLedgerSuffixCount: state.economy.ledger.length,
    },
  };
}

function currencyTotal(state: M5WorldState): number {
  return state.economy.accounts
    .filter((account) => account.resourceId === CURRENCY_RESOURCE_ID)
    .reduce((sum, account) => sum + account.balance, 0);
}

function assertGenesisOfferInvariant(seed: string, professionId: string | null): void {
  const world = createM5World({ seed, professionId, registry: REGISTRY });
  expect(world.origin).toBe('new');
  expect(SCHEMA.safeParse(world).success).toBe(true);

  const controlledId = world.politics.controlledCharacterId!;
  const controlled = world.characters.find((character) => character.characterId === controlledId)!;
  expect(controlled).toBeDefined();

  const npcOffers = world.contracts.filter((contract) =>
    contract.status === 'open' && contract.issuerCharacterId !== controlledId);
  expect(npcOffers).toHaveLength(1);
  const offer = npcOffers[0]!;

  const issuerOffice = world.politics.offices.find((office) => office.holderId === offer.issuerCharacterId);
  expect(issuerOffice).toBeDefined();
  expect(offer.issuerOfficeId).toBe(issuerOffice!.officeId);
  expect(offer.objective.kind).toBe('reach_province');
  if (offer.objective.kind !== 'reach_province') throw new Error('genesis offer objective is not reach_province');
  const settlement = world.economy.settlements.find((entry) => entry.settlementId === issuerOffice!.settlementId);
  expect(settlement).toBeDefined();
  expect(offer.objective.targetProvinceId).toBe(settlement!.provinceId);
  expect(offer.objective.targetProvinceId).not.toBe(controlled.locationId);
  expect(offer.deadlineMonthIndex).toBe(12);
  expect(offer.rewardResourceId).toBe(CURRENCY_RESOURCE_ID);
  expect(offer.rewardQuantity).toBe(1);
  expect(offer.recipientCharacterId).toBeNull();
  expect(offer.recipientRewardAccountId).toBeNull();

  const issuerAccount = world.economy.accounts.find((account) => account.accountId === offer.issuerAccountId);
  expect(issuerAccount).toBeDefined();
  expect(issuerAccount!.kind).toBe('settlement');
  if (issuerAccount!.kind !== 'settlement') throw new Error('issuer account is not a settlement account');
  expect(issuerAccount!.settlementId).toBe(issuerOffice!.settlementId);
  expect(issuerAccount!.resourceId).toBe(CURRENCY_RESOURCE_ID);
  expect(issuerAccount!.balance).toBe(23);
  const escrowAccounts = world.economy.accounts.filter((account) => account.kind === 'escrow');
  expect(escrowAccounts).toHaveLength(1);
  expect(escrowAccounts[0]!.accountId).toBe(offer.escrowAccountId);
  expect(escrowAccounts[0]!.balance).toBe(1);
  expect(world.economy.ledgerSequence).toBe(2);
  expect(world.economy.ledger).toHaveLength(2);
  expect(currencyTotal(world)).toBe(INITIAL_CURRENCY_TOTAL);

  const createdEvents = world.events.filter((event) => event.type === 'contract_created');
  expect(createdEvents).toHaveLength(1);
  const created = createdEvents[0]! as unknown as {
    budgetClass: string;
    commandExecutionId: string | null;
    eventFormatVersion: number;
    monthIndex: number;
    payload: { contractId: string; issuerCharacterId: string };
  };
  expect(created.budgetClass).toBe('public_command');
  expect(created.eventFormatVersion).toBe(5);
  expect(created.monthIndex).toBe(0);
  expect(created.commandExecutionId).not.toBeNull();
  expect(world.currentMonthCommandExecutionIds).toEqual([created.commandExecutionId as never]);
  expect(created.payload.contractId).toBe(offer.contractId);
  expect(created.payload.issuerCharacterId).toBe(offer.issuerCharacterId);

  const accepted = executeM5Command(world, {
    commandId: `cmd-genesis-accept-${seed}`.replace(/[^A-Za-z0-9._:#-]/g, '-').slice(0, 150),
    actorId: controlledId,
    expectedRevision: world.revision,
    kind: 'accept_contract',
    payload: { actingCharacterId: controlledId, contractId: offer.contractId },
  }, currentArchive(world));
  m5CommandResultSchema.parse(accepted.result);
  expect(accepted.result.status).toBe('applied');
  expect(SCHEMA.safeParse(accepted.state).success).toBe(true);
  expect(accepted.state.revision).toBe(world.revision + 1);
  const acceptedContract = accepted.state.contracts.find((contract) => contract.contractId === offer.contractId)!;
  expect(acceptedContract.status).toBe('accepted');
  expect(acceptedContract.recipientCharacterId).toBe(controlledId);
  expect(acceptedContract.issuerCharacterId).toBe(offer.issuerCharacterId);
  expect(acceptedContract.issuerOfficeId).toBe(offer.issuerOfficeId);
  expect(acceptedContract.issuerAccountId).toBe(offer.issuerAccountId);
  expect(acceptedContract.escrowAccountId).toBe(offer.escrowAccountId);
  const acceptedCreated = accepted.state.events.find((event) => event.type === 'contract_created') as unknown as {
    payload: { issuerCharacterId: string };
  };
  expect(acceptedCreated.payload.issuerCharacterId).toBe(offer.issuerCharacterId);
  expect(accepted.state.events.filter((event) => event.type === 'contract_accepted')).toHaveLength(1);
  expect(currencyTotal(accepted.state)).toBe(INITIAL_CURRENCY_TOTAL);
}

describe('M5 fresh-world genesis contract offer', () => {
  it('property: a normally created world holds one NPC-issued open contract the controlled actor can accept', { timeout: 60_000 }, () => {
    fc.assert(
      fc.property(SEED_ARBITRARY, PROFESSION_ARBITRARY, (seed, professionId) => {
        assertGenesisOfferInvariant(seed, professionId);
      }),
      { numRuns: 25, seed: 20261216 },
    );
  });

  it('regression: seed "a" without a profession receives the same genesis offer', () => {
    assertGenesisOfferInvariant('a', null);
  });

  it('is deterministic for the genesis offer across repeated creation', () => {
    const first = createM5World({ seed: 'm5-genesis-determinism', professionId: 'shinobi-m5:profession-2', registry: REGISTRY });
    const second = createM5World({ seed: 'm5-genesis-determinism', professionId: 'shinobi-m5:profession-2', registry: REGISTRY });
    expect(second).toEqual(first);
    expect(hashM5WorldState(second)).toBe(hashM5WorldState(first));
  });

  it('property: migrated M3/M4 worlds keep their source contracts and gain no genesis contract', { timeout: 60_000 }, () => {
    const m4Registry = createM4Registry();
    const m3Registry = createM3MapRegistry();
    fc.assert(
      fc.property(SEED_ARBITRARY, (seed) => {
        const m4 = createM4World({ seed, registry: m4Registry });
        const migratedM4 = migrateM4WorldToM5(m4, m4.events, { registry: REGISTRY });
        expect(migratedM4.state.contracts).toEqual(m4.contracts);
        expect(migratedM4.history.events.filter((event) => event.type === 'contract_created'))
          .toEqual(m4.events.filter((event) => event.type === 'contract_created'));
        expect(migratedM4.state.currentMonthCommandExecutionIds).toEqual([]);

        const m3 = createM3World({ seed, registry: m3Registry });
        const migratedM3 = migrateM3WorldToM5(m3, m3.events, { registry: REGISTRY });
        expect(migratedM3.state.contracts).toEqual(m3.contracts);
        expect(migratedM3.history.events.filter((event) => event.type === 'contract_created'))
          .toEqual(m3.events.filter((event) => event.type === 'contract_created'));
        expect(migratedM3.state.currentMonthCommandExecutionIds).toEqual([]);
      }),
      { numRuns: 8, seed: 20261216 },
    );
  });
});
