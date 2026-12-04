import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { executeCommand } from '../../src/simulation/core/engine';
import { hashCanonical } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { ContentRegistry, createM3MapRegistry } from '../../src/simulation/core/registry';
import { createM3World, createWorld, hashWorldState } from '../../src/simulation/core/state';
import { commandIdSchema, m3ArchiveEventSchema, type M3WorldState, type WorldState } from '../../src/simulation/core/types';
import {
  M3_MAX_ACTIVE_CONTRACTS,
  checkM3EventBudget,
  checkM3LedgerDetailSuffixBudget,
  checkM3LedgerMonthBudget,
} from '../../src/simulation/core/m3Budget';
import {
  ArchiveError,
  createM3PortableArchive,
  createPortableArchive,
  parseM3PortableArchive,
  serializeM3PortableArchive,
} from '../../src/persistence/archive';
import { applyEconomyOperations } from '../../src/simulation/economy';
import { migrateM2SourceToM3 } from '../../src/persistence/m3Migration';
import { normalizeM2Source } from '../../src/persistence/m3Source';
import { M3SaveConflictError, openM3SaveStore, retainedM3LedgerSuffixCount } from '../../src/persistence/m3Store';
import { openSaveStore } from '../../src/persistence/store';
import { readRawRecord } from './m1TestStoreHelpers';

async function storedM2Source(factory: IDBFactory, dbName: string, seed: string, months = 1) {
  const registry = createM3MapRegistry();
  const created = createWorld({ seed, registry });
  const advanced = executeCommand(created, {
    commandId: `${seed}-advance`,
    actorId: created.controllerId,
    expectedRevision: created.revision,
    kind: 'advance',
    payload: { months, interruptionPolicy: 'none' },
  });
  expect(advanced.result.status).toBe('applied');
  const m2 = openSaveStore({ indexedDB: factory, dbName });
  await m2.save(advanced.state);
  m2.close();
  return { registry, source: advanced.state };
}

async function migrated(
  factory: IDBFactory,
  dbName: string,
  seed: string,
) {
  const { registry, source } = await storedM2Source(factory, dbName, seed);
  const store = openM3SaveStore({ indexedDB: factory, dbName });
  const result = await store.migrateStored(source.worldId, registry);
  return { registry, source, store, result };
}

/** Adds living characters whose initialization events were never recorded. */
function withUninitializedCharacters(state: WorldState, count: number): WorldState {
  const crafted = structuredClone(state);
  for (let index = 0; index < count; index += 1) {
    const source = crafted.characters[index % state.characters.length]!;
    const characterId = deriveStableId('character', `${state.worldId}|uninitialized|${index}`) as typeof source.characterId;
    const goalIds = source.goalIds.map((goalId) => {
      const goal = crafted.goals.find((candidate) => candidate.goalId === goalId)!;
      const nextGoalId = deriveStableId('goal', `${characterId}|${goalId}`) as typeof goal.goalId;
      crafted.goals.push({ ...goal, goalId: nextGoalId, actorId: characterId });
      return nextGoalId;
    });
    crafted.characters.push({ ...source, characterId, goalIds, activeActivityId: null });
  }
  return crafted;
}

/**
 * Builds a valid migrated portable archive whose history continues past the
 * world_migrated marker with initialization events for the added characters.
 */
function migratedPortableWithPostMarkerEvents(seed: string) {
  const registry = createM3MapRegistry();
  const created = createWorld({ seed, registry });
  const advanced = executeCommand(created, {
    commandId: `${seed}-advance`,
    actorId: created.controllerId,
    expectedRevision: created.revision,
    kind: 'advance',
    payload: { months: 1, interruptionPolicy: 'none' },
  });
  expect(advanced.result.status).toBe('applied');
  const source = withUninitializedCharacters(advanced.state, 3);
  const migration = migrateM2SourceToM3(normalizeM2Source(source, source.events), registry);
  const markerSequence = migration.state.contractFactsStartSequence;
  const headSequence = migration.state.eventSequence;
  expect(headSequence).toBeGreaterThan(markerSequence);
  const text = serializeM3PortableArchive(createM3PortableArchive(
    migration.state,
    1_700_000_000_000,
    migration.history,
    registry,
  ));
  return { registry, text, markerSequence, headSequence };
}

/** Rewrites the fact boundary and re-binds both archive checksums to it. */
function retargetContractFactsBoundary(text: string, boundary: number): string {
  const archive = JSON.parse(text) as {
    state: M3WorldState;
    checksum: string;
    objectiveHistory: {
      formatVersion: number;
      archiveFloorSequence: number;
      headSequence: number;
      legacyEventsUnavailable: number;
      contractFactsStartSequence: number;
      events: unknown[];
      checksum: string;
    };
  };
  archive.state = { ...archive.state, contractFactsStartSequence: boundary };
  archive.checksum = hashCanonical(archive.state);
  const history = archive.objectiveHistory;
  history.contractFactsStartSequence = boundary;
  history.checksum = hashCanonical({
    formatVersion: history.formatVersion,
    archiveFloorSequence: history.archiveFloorSequence,
    headSequence: history.headSequence,
    legacyEventsUnavailable: history.legacyEventsUnavailable,
    contractFactsStartSequence: boundary,
    events: history.events,
  });
  return JSON.stringify(archive);
}

/**
 * Stores a migrated world whose history continues past the `world_migrated`
 * marker with initialization events for characters the M2 save never recorded.
 * This is the stored analogue of `migratedPortableWithPostMarkerEvents`.
 */
async function storedMigratedWithPostMarkerEvents(factory: IDBFactory, dbName: string, seed: string) {
  const registry = createM3MapRegistry();
  const created = createWorld({ seed, registry });
  const advanced = executeCommand(created, {
    commandId: `${seed}-advance`,
    actorId: created.controllerId,
    expectedRevision: created.revision,
    kind: 'advance',
    payload: { months: 1, interruptionPolicy: 'none' },
  });
  expect(advanced.result.status).toBe('applied');
  const source = withUninitializedCharacters(advanced.state, 3);
  const m2 = openSaveStore({ indexedDB: factory, dbName });
  await m2.save(source);
  m2.close();
  const store = openM3SaveStore({ indexedDB: factory, dbName });
  const result = await store.migrateStored(source.worldId, registry);
  expect(result.state.origin).not.toBe('new');
  expect(result.state.eventSequence).toBeGreaterThan(result.state.contractFactsStartSequence);
  return { registry, store, result };
}

/**
 * Rewrites the stored migrated head, header and state checksum so the fact
 * boundary moves forward while every stored batch stays internally valid.
 */
async function retargetStoredContractFactsBoundary(
  factory: IDBFactory,
  dbName: string,
  worldId: string,
  boundary: number,
): Promise<void> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(dbName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(['worlds', 'objectiveArchives'], 'readwrite');
      const worlds = transaction.objectStore('worlds');
      const archives = transaction.objectStore('objectiveArchives');
      const headRead = worlds.get(worldId);
      headRead.onerror = () => reject(headRead.error);
      headRead.onsuccess = () => {
        const head = headRead.result as {
          worldId: string;
          archive: { state: M3WorldState; checksum: string };
        };
        expect(head.archive.state.origin).not.toBe('new');
        const state = { ...head.archive.state, contractFactsStartSequence: boundary };
        head.archive = {
          ...head.archive,
          state,
          checksum: hashWorldState(state as unknown as Parameters<typeof hashWorldState>[0]),
        };
        worlds.put(head);
        const headerRead = archives.get(worldId);
        headerRead.onerror = () => reject(headerRead.error);
        headerRead.onsuccess = () => {
          archives.put({ ...(headerRead.result as Record<string, unknown>), contractFactsStartSequence: boundary });
        };
      };
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

function withArchivedContractFacts(base: M3WorldState): { state: M3WorldState; history: M3WorldState['events'] } {
  const issuer = base.characters[0]!;
  const issuerOffice = base.politics.offices.find((office) => office.holderId === issuer.characterId)!;
  const recipient = base.characters[1]!;
  const settlementAccounts = base.economy.accounts.filter((account): account is Extract<M3WorldState['economy']['accounts'][number], { kind: 'settlement' }> => account.kind === 'settlement');
  const issuerAccount = settlementAccounts.find((account) => account.settlementId === issuerOffice.settlementId
    && account.resourceId === 'shinobi-m3:resource-currency')!;
  const rewardAccount = settlementAccounts.find((account) => account.settlementId !== issuerOffice.settlementId
    && account.resourceId === 'shinobi-m3:resource-currency')!;
  const deliverySourceAccount = settlementAccounts.find((account) => account.resourceId === 'shinobi-m3:resource-food')!;
  const deliveryDestinationAccount = settlementAccounts.find((account) => account.resourceId === 'shinobi-m3:resource-food'
    && account.accountId !== deliverySourceAccount.accountId)!;
  const contractId = deriveStableId('contract', `${base.worldId}|archive-facts`);
  const deliveryId = deriveStableId('delivery', `${contractId}|delivery-1`);
  const escrowAccountId = deriveStableId('account', `escrow|${contractId}|shinobi-m3:resource-currency`);
  const executionIds = ['contract-create', 'contract-accept', 'contract-deliver', 'contract-settle'].map((id) => commandIdSchema.parse(id));
  const common = (index: number, commandExecutionId: string) => ({
    eventFormatVersion: 3 as const,
    id: formatSequenceId('evt', base.eventSequence + index + 1),
    monthIndex: base.clock.monthIndex,
    sequence: base.eventSequence + index + 1,
    participants: [{ kind: 'contract' as const, id: contractId }],
    causalRefs: [],
    visibility: 'objective' as const,
    budgetClass: 'public_command' as const,
    commandExecutionId,
  });
  const facts = [
    m3ArchiveEventSchema.parse({
      ...common(0, executionIds[0]!),
      type: 'contract_created',
      payload: {
        contractId,
        issuerCharacterId: issuer.characterId,
        issuerOfficeId: issuerOffice.officeId,
        issuerAccountId: issuerAccount.accountId,
        escrowAccountId,
        objective: { kind: 'deliver_resource', resourceId: 'shinobi-m3:resource-food', quantity: 1, destinationAccountId: deliveryDestinationAccount.accountId },
        deadlineMonthIndex: base.clock.monthIndex,
        rewardResourceId: 'shinobi-m3:resource-currency',
        rewardQuantity: 1,
      },
    }),
    m3ArchiveEventSchema.parse({
      ...common(1, executionIds[1]!),
      type: 'contract_accepted',
      payload: { contractId, recipientCharacterId: recipient.characterId, rewardAccountId: rewardAccount.accountId },
    }),
    m3ArchiveEventSchema.parse({
      ...common(2, executionIds[2]!),
      type: 'resources_transferred',
      payload: {
        sourceAccountId: deliverySourceAccount.accountId,
        destinationAccountId: deliveryDestinationAccount.accountId,
        resourceId: 'shinobi-m3:resource-food',
        requested: 1,
        transferred: 1,
        shortfall: 0,
        contractId,
        deliveryId,
        receiptFingerprint: hashCanonical({ contractId, deliveryId }),
      },
    }),
    m3ArchiveEventSchema.parse({
      ...common(3, executionIds[2]!),
      type: 'contract_delivery_progressed',
      payload: { contractId, deliveryId, requested: 1, transferred: 1, shortfall: 0, cumulativeDelivered: 1 },
    }),
    m3ArchiveEventSchema.parse({
      ...common(4, executionIds[3]!),
      type: 'contract_completed',
      payload: {
        contractId,
        outcome: 'completed',
        settledAmount: 1,
        settledResourceId: 'shinobi-m3:resource-currency',
        issuerAccountId: issuerAccount.accountId,
        recipientCharacterId: recipient.characterId,
        recipientAccountId: rewardAccount.accountId,
      },
    }),
    m3ArchiveEventSchema.parse({
      ...common(5, executionIds[3]!),
      type: 'contract_settled',
      payload: {
        contractId,
        outcome: 'completed',
        amount: 1,
        resourceId: 'shinobi-m3:resource-currency',
        sourceAccountId: escrowAccountId,
        destinationAccountId: rewardAccount.accountId,
      },
    }),
  ];
  const state = structuredClone(base);
  const economy = applyEconomyOperations({
    state: base.economy,
    monthIndex: base.clock.monthIndex,
    historyComplete: true,
    operations: [
      {
        kind: 'escrow_deposit',
        contractId,
        resourceId: 'shinobi-m3:resource-currency',
        sourceAccountId: issuerAccount.accountId,
        amount: 1,
        commandExecutionId: executionIds[0]!,
      },
      {
        kind: 'contract_delivery',
        contractId,
        sourceAccountId: deliverySourceAccount.accountId,
        destinationAccountId: deliveryDestinationAccount.accountId,
        contractDestinationAccountId: deliveryDestinationAccount.accountId,
        resourceId: 'shinobi-m3:resource-food',
        requested: 1,
        remainingQuantity: 1,
        commandExecutionId: executionIds[2]!,
      },
      {
        kind: 'escrow_payment',
        contractId,
        resourceId: 'shinobi-m3:resource-currency',
        destinationAccountId: rewardAccount.accountId,
        commandExecutionId: executionIds[3]!,
      },
    ],
  });
  if (!economy.ok) throw new Error(`Test economy effects failed: ${economy.code}`);
  state.economy = economy.state;
  state.events = [...base.events, ...facts];
  state.eventSequence = facts.at(-1)!.sequence;
  state.currentMonthEventCount += facts.length;
  state.currentMonthCommandExecutionIds = [...new Set([
    ...state.currentMonthCommandExecutionIds,
    ...executionIds,
  ])].sort(compareStableIds);
  state.revision += executionIds.length;
  return { state, history: state.events };
}

async function contractFactsFixture(seed: string, factory = new IDBFactory()) {
  const registry = createM3MapRegistry();
  const base = createM3World({ seed, registry });
  const { state, history } = withArchivedContractFacts(base);
  const created = history.find((event) => event.type === 'contract_created');
  if (!created || created.type !== 'contract_created') throw new Error('Test history is missing contract creation');
  const transferred = history.find((event) => event.type === 'resources_transferred'
    && event.payload.contractId === created.payload.contractId);
  if (!transferred || transferred.type !== 'resources_transferred' || transferred.payload.deliveryId === null) {
    throw new Error('Test history is missing the linked delivery receipt');
  }
  const dbName = `${seed}-db`;
  const store = openM3SaveStore({ indexedDB: factory, dbName });
  await store.save(state, history, registry);
  return {
    registry,
    state,
    store,
    factory,
    dbName,
    contractId: created.payload.contractId,
    deliveryId: transferred.payload.deliveryId,
  };
}

function countSnapshots(factory: IDBFactory): { factory: IDBFactory; snapshotCount: () => number } {
  let count = 0;
  const wrapDatabase = (database: IDBDatabase): IDBDatabase => new Proxy(database, {
    get(target, property) {
      if (property === 'transaction') {
        return (names: string | string[], mode?: IDBTransactionMode) => {
          count += 1;
          return target.transaction(names, mode);
        };
      }
      const value = Reflect.get(target, property, target) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const wrapped = {
    open(name: string, version?: number) {
      const request = version === undefined ? factory.open(name) : factory.open(name, version);
      return new Proxy(request, {
        get(target, property) {
          if (property === 'result') return wrapDatabase(target.result);
          const value = Reflect.get(target, property, target) as unknown;
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    },
  } as unknown as IDBFactory;
  return { factory: wrapped, snapshotCount: () => count };
}

describe('M3 durable archive and portable history', () => {
  it('[M3-PER-06] rejects contract facts from a valid archive with another content manifest', async () => {
    const currentRegistry = createM3MapRegistry();
    let run = 0;

    await fc.assert(fc.asyncProperty(fc.integer({ min: 0, max: 0xffff_ffff }), async (marker) => {
      const seed = `m3-archive-foreign-manifest-${run++}`;
      const definitions = currentRegistry.definitions().map((definition) => definition.id === 'shinobi-m1:location-hidden-leaf'
        ? { ...definition, data: { displayKey: `map.hidden.leaf.review-${marker}` } }
        : definition);
      const registry = new ContentRegistry(currentRegistry.manifest().packs.map((pack) => ({
        id: pack.id,
        version: pack.version,
        definitions: definitions.filter((definition) => definition.id.startsWith(`${pack.id}:`)),
      })));
      const base = createM3World({ seed, registry });
      const { state, history } = withArchivedContractFacts(base);
      const created = history.find((event) => event.type === 'contract_created');
      if (!created || created.type !== 'contract_created') throw new Error('Test archive is missing contract creation');
      const store = openM3SaveStore({ indexedDB: new IDBFactory(), dbName: `${seed}-db` });
      try {
        await store.save(state, history, registry);

        await expect(store.readArchivedContractFacts(state.worldId, state.revision, created.payload.contractId))
          .rejects.toMatchObject({ code: 'IMPORT_INCOMPATIBLE' });
      } finally {
        store.close();
      }
    }), { seed: 20261227, numRuns: 12 });
  });

  it('[M3-PER-06] reads terminal and delivery facts from one revision-checked archive snapshot', async () => {
    const registry = createM3MapRegistry();
    const base = createM3World({ seed: 'm3-archived-contract-facts', registry });
    const { state, history } = withArchivedContractFacts(base);
    const store = openM3SaveStore({ indexedDB: new IDBFactory(), dbName: 'm3-archived-contract-facts' });
    try {
      await store.save(state, history, registry);
      const created = history.find((event) => event.type === 'contract_created');
      if (!created || created.type !== 'contract_created') throw new Error('Test history is missing contract creation');
      const contractId = created.payload.contractId;
      const transferred = history.find((event) => event.type === 'resources_transferred'
        && event.payload.contractId === contractId);
      if (!transferred || transferred.type !== 'resources_transferred' || transferred.payload.deliveryId === null) {
        throw new Error('Test history is missing the linked delivery receipt');
      }
      const deliveryId = transferred.payload.deliveryId;

      const complete = await store.readArchivedContractFacts(state.worldId, state.revision, contractId, deliveryId);
      expect(complete.headRevision).toBe(state.revision);
      expect(complete.terminalSettlement).toMatchObject({ type: 'contract_settled', payload: { contractId, outcome: 'completed' } });
      expect(complete.deliveryReceipt).toMatchObject({ type: 'resources_transferred', payload: { contractId, deliveryId } });

      const withoutReceipt = await store.readArchivedContractFacts(state.worldId, state.revision, contractId);
      expect(withoutReceipt.terminalSettlement).toEqual(complete.terminalSettlement);
      expect(withoutReceipt.deliveryReceipt).toBeNull();
      await expect(store.readArchivedContractFacts(state.worldId, state.revision - 1, contractId))
        .rejects.toBeInstanceOf(M3SaveConflictError);
    } finally {
      store.close();
    }
  });

  it('[M3-PER-06] batch reads terminal and delivery facts from one revision-checked snapshot', async () => {
    const fixture = await contractFactsFixture('m3-archive-facts-batch');
    const { state, store, contractId, deliveryId } = fixture;
    const missingContractId = deriveStableId('contract', `${state.worldId}|batch-missing`);
    const missingDeliveryId = deriveStableId('delivery', `${contractId}|batch-missing-delivery`);
    try {
      const requests = [
        { contractId, deliveryId },
        { contractId },
        { contractId, deliveryId: missingDeliveryId },
        { contractId: missingContractId },
        { contractId, deliveryId },
      ];
      const results = await store.readArchivedContractFactsBatch(state.worldId, state.revision, requests);
      expect(results).toHaveLength(requests.length);
      expect(results[0]).toMatchObject({
        headRevision: state.revision,
        terminalSettlement: { type: 'contract_settled', payload: { contractId, outcome: 'completed' } },
        deliveryReceipt: { type: 'resources_transferred', payload: { contractId, deliveryId } },
      });
      expect(results[1]!.terminalSettlement).toEqual(results[0]!.terminalSettlement);
      expect(results[1]!.deliveryReceipt).toBeNull();
      expect(results[2]!.terminalSettlement).toEqual(results[0]!.terminalSettlement);
      expect(results[2]!.deliveryReceipt).toBeNull();
      expect(results[3]).toEqual({ headRevision: state.revision, terminalSettlement: null, deliveryReceipt: null });
      expect(results[4]).toEqual(results[0]);

      const singles = await Promise.all(requests.map((request) => store.readArchivedContractFacts(
        state.worldId,
        state.revision,
        request.contractId,
        request.deliveryId,
      )));
      expect(results).toEqual(singles);
      expect(await store.readArchivedContractFactsBatch(state.worldId, state.revision, [])).toEqual([]);

      await expect(store.readArchivedContractFactsBatch(state.worldId, state.revision - 1, requests))
        .rejects.toBeInstanceOf(M3SaveConflictError);
      await expect(store.readArchivedContractFactsBatch('m3-archive-facts-batch-missing-world', state.revision, requests))
        .rejects.toBeInstanceOf(M3SaveConflictError);
    } finally {
      store.close();
    }
  });

  it('[M3-PER-06] batch reads a request list at the 48-active-contract cap using one snapshot', async () => {
    const counter = countSnapshots(new IDBFactory());
    const fixture = await contractFactsFixture('m3-archive-facts-cap', counter.factory);
    const { state, store, contractId, deliveryId } = fixture;
    try {
      const requests = Array.from({ length: M3_MAX_ACTIVE_CONTRACTS }, (_, index) => index === 0
        ? { contractId, deliveryId }
        : index === M3_MAX_ACTIVE_CONTRACTS - 1
          ? { contractId }
          : {
              contractId: deriveStableId('contract', `${state.worldId}|cap-${index}`),
              deliveryId: deriveStableId('delivery', `${state.worldId}|cap-delivery-${index}`),
            });
      expect(requests).toHaveLength(48);
      const before = counter.snapshotCount();
      const results = await store.readArchivedContractFactsBatch(state.worldId, state.revision, requests);
      expect(counter.snapshotCount() - before).toBe(1);
      expect(results).toHaveLength(M3_MAX_ACTIVE_CONTRACTS);
      expect(results[0]!.terminalSettlement).not.toBeNull();
      expect(results[0]!.deliveryReceipt).not.toBeNull();
      expect(results[M3_MAX_ACTIVE_CONTRACTS - 1]).toEqual({
        headRevision: state.revision,
        terminalSettlement: results[0]!.terminalSettlement,
        deliveryReceipt: null,
      });
      for (const result of results.slice(1, -1)) {
        expect(result).toEqual({ headRevision: state.revision, terminalSettlement: null, deliveryReceipt: null });
      }
    } finally {
      store.close();
    }
  });

  it('[M3-PER-06] batch facts are independent of request order and repeated requests', async () => {
    const fixture = await contractFactsFixture('m3-archive-facts-order');
    const { state, store, contractId, deliveryId } = fixture;
    try {
      const pool = [
        { contractId, deliveryId },
        { contractId },
        { contractId, deliveryId: deriveStableId('delivery', `${contractId}|order-missing`) },
        { contractId: deriveStableId('contract', `${state.worldId}|order-missing`) },
        {
          contractId: deriveStableId('contract', `${state.worldId}|order-missing`),
          deliveryId: deriveStableId('delivery', `${state.worldId}|order-missing-delivery`),
        },
      ];
      const expected = await Promise.all(pool.map((request) => store.readArchivedContractFacts(
        state.worldId,
        state.revision,
        request.contractId,
        request.deliveryId,
      )));
      await fc.assert(fc.asyncProperty(
        fc.array(fc.integer({ min: 0, max: pool.length - 1 }), { maxLength: 20 }),
        async (indices) => {
          const requests = indices.map((index) => pool[index]!);
          const results = await store.readArchivedContractFactsBatch(state.worldId, state.revision, requests);
          expect(results).toHaveLength(requests.length);
          results.forEach((result, position) => {
            expect(result).toEqual(expected[indices[position]!]);
          });
          const reversed = await store.readArchivedContractFactsBatch(
            state.worldId,
            state.revision,
            [...requests].reverse(),
          );
          expect([...reversed].reverse()).toEqual(results);
        },
      ), { numRuns: 25 });
    } finally {
      store.close();
    }
  });

  it('[M3-PER-06] batch facts fail closed when an archived batch is damaged', async () => {
    const fixture = await contractFactsFixture('m3-archive-facts-damaged');
    const { state, store, factory, dbName, contractId, deliveryId } = fixture;
    try {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = factory.open(dbName);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction('objectiveEvents', 'readwrite');
        const batches = transaction.objectStore('objectiveEvents');
        const read = batches.index('worldId').getAll(state.worldId);
        read.onsuccess = () => {
          for (const batch of read.result as Array<Record<string, unknown>>) {
            batches.put({ ...batch, checksum: `sha256:${'0'.repeat(64)}` });
          }
        };
        read.onerror = () => reject(read.error);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
      database.close();

      const requests = [
        { contractId, deliveryId },
        { contractId: deriveStableId('contract', `${state.worldId}|damaged-missing`) },
      ];
      await expect(store.readArchivedContractFactsBatch(state.worldId, state.revision, requests))
        .rejects.toBeInstanceOf(ArchiveError);
      await expect(store.readArchivedContractFacts(state.worldId, state.revision, contractId, deliveryId))
        .rejects.toBeInstanceOf(ArchiveError);
    } finally {
      store.close();
    }
  });

  it('[M3-PER-02/05] round-trips a migrated world through the portable archive', async () => {
    const factory = new IDBFactory();
    const dbName = 'm3-archive-round-trip';
    const { registry, source, store, result } = await migrated(factory, dbName, 'm3-archive-round-trip');
    const history = await store.readArchivedObjectiveEvents(result.worldId, registry);
    const text = await store.exportPortableArchive(result.worldId, registry, 1_700_000_000_123);
    const parsed = JSON.parse(text) as {
      engineVersion: string;
      objectiveHistory: { formatVersion: number; contractFactsStartSequence: number };
    };
    expect(parsed.engineVersion).toBe('0.5.0');
    expect(parsed.objectiveHistory.formatVersion).toBe(2);
    expect(parsed.objectiveHistory.contractFactsStartSequence).toBe(result.state.contractFactsStartSequence);
    store.close();

    const otherFactory = new IDBFactory();
    const otherStore = openM3SaveStore({ indexedDB: otherFactory, dbName: 'm3-archive-round-trip-import' });
    const installed = await otherStore.installPortableWithRegistry(text, registry);
    expect(installed).toEqual({ worldId: result.worldId, revision: result.state.revision, installed: true });

    const loaded = await otherStore.loadM3(result.worldId, registry);
    expect(loaded.status).toBe('loaded');
    if (loaded.status !== 'loaded') return;
    expect(hashCanonical(loaded.state)).toBe(hashCanonical(result.state));
    expect(loaded.state.currentMonthEventCount).toBe(result.state.currentMonthEventCount);
    expect(loaded.state.currentMonthBirthCount).toBe(result.state.currentMonthBirthCount);
    expect(loaded.state.currentMonthCommandExecutionIds).toEqual(result.state.currentMonthCommandExecutionIds);
    expect(loaded.state.contractFactsStartSequence).toBe(result.state.contractFactsStartSequence);
    expect(await otherStore.readArchivedObjectiveEvents(result.worldId, registry)).toEqual(history);

    const second = await otherStore.installPortableWithRegistry(text, registry);
    expect(second.installed).toBe(false);
    otherStore.close();
    expect(source.engineVersion).toBe('0.4.0');
  });

  it('[M3-PER-05] requires the migration marker at the migrated contract fact boundary', () => {
    const { registry, text, markerSequence, headSequence } = migratedPortableWithPostMarkerEvents('m3-archive-post-marker-boundary');
    const parsed = parseM3PortableArchive(text, registry);
    expect(parsed.state.contractFactsStartSequence).toBe(markerSequence);
    expect(parsed.objectiveEvents.find((event) => event.sequence === markerSequence)?.type).toBe('world_migrated');
    expect(headSequence).toBeGreaterThan(markerSequence);
    expect(() => parseM3PortableArchive(retargetContractFactsBoundary(text, markerSequence + 1), registry))
      .toThrow(ArchiveError);
  });

  it('[M3-PER-05] fast-check: rejects every post-marker contract fact boundary', () => {
    const { registry, text, markerSequence, headSequence } = migratedPortableWithPostMarkerEvents('m3-archive-post-marker-property');
    fc.assert(fc.property(
      fc.integer({ min: markerSequence + 1, max: headSequence }),
      (boundary) => {
        expect(() => parseM3PortableArchive(retargetContractFactsBoundary(text, boundary), registry))
          .toThrow(ArchiveError);
      },
    ), { seed: 20261222, numRuns: 20 });
  });

  it('[M3-PER-05] keeps fresh-world contract facts at the first initialization event', () => {
    const registry = createM3MapRegistry();
    const state = createM3World({ seed: 'm3-archive-fresh-boundary', registry });
    const text = serializeM3PortableArchive(createM3PortableArchive(state, 0, state.events, registry));
    const parsed = parseM3PortableArchive(text, registry);
    expect(parsed.state.origin).toBe('new');
    expect(parsed.state.contractFactsStartSequence).toBe(1);
    expect(parsed.objectiveEvents[0]?.type).toBe('character_initialized');
  });

  it('[M3-PER-05] rejects a stored migrated archive whose fact boundary skips the migration marker', async () => {
    const factory = new IDBFactory();
    const dbName = 'm3-archive-stored-post-marker-boundary';
    const { registry, store, result } = await storedMigratedWithPostMarkerEvents(
      factory,
      dbName,
      'm3-archive-stored-post-marker-boundary',
    );
    try {
      const markerSequence = result.state.contractFactsStartSequence;
      const history = await store.readArchivedObjectiveEvents(result.worldId, registry);
      expect(history.find((event) => event.sequence === markerSequence)?.type).toBe('world_migrated');
      expect((await store.loadM3(result.worldId, registry)).status).toBe('loaded');

      await retargetStoredContractFactsBoundary(factory, dbName, result.worldId, markerSequence + 1);

      expect(await store.loadM3(result.worldId, registry)).toMatchObject({ status: 'corrupt' });
      await expect(store.readArchivedObjectiveEvents(result.worldId, registry))
        .rejects.toBeInstanceOf(ArchiveError);
    } finally {
      store.close();
    }
  });

  it('[M3-PER-05] fast-check: rejects every stored migrated boundary that skips the marker', async () => {
    const probeFactory = new IDBFactory();
    const probe = await storedMigratedWithPostMarkerEvents(
      probeFactory,
      'm3-archive-stored-post-marker-property-probe',
      'm3-archive-stored-post-marker-property-probe',
    );
    const span = probe.result.state.eventSequence - probe.result.state.contractFactsStartSequence;
    probe.store.close();
    expect(span).toBeGreaterThan(0);

    await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: span }), async (offset) => {
      const factory = new IDBFactory();
      const seed = `m3-archive-stored-post-marker-property-${offset}`;
      const { registry, store, result } = await storedMigratedWithPostMarkerEvents(factory, seed, seed);
      try {
        const markerSequence = result.state.contractFactsStartSequence;
        await retargetStoredContractFactsBoundary(factory, seed, result.worldId, markerSequence + offset);
        expect(await store.loadM3(result.worldId, registry)).toMatchObject({ status: 'corrupt' });
      } finally {
        store.close();
      }
    }), { seed: 20261223, numRuns: 10 });
  });

  it('[M3-PER-03] keeps a migrated world idempotent after its target is saved and reopened', async () => {
    const factory = new IDBFactory();
    const dbName = 'm3-archive-idempotent-after-save';
    const { registry, source, store, result } = await migrated(factory, dbName, 'm3-archive-idempotent-after-save');
    const history = await store.readArchivedObjectiveEvents(result.worldId, registry);

    const saved = await store.save({ ...result.state, revision: 1 }, history, registry, { expectedPreviousRevision: 0 });
    expect(saved.revision).toBe(1);
    store.close();

    const reopened = openM3SaveStore({ indexedDB: factory, dbName });
    const again = await reopened.migrateStored(source.worldId, registry);
    expect(again.alreadyMigrated).toBe(true);
    expect(again.worldId).toBe(result.worldId);
    expect(again.state.revision).toBe(1);
    const loaded = await reopened.loadM3(result.worldId, registry);
    expect(loaded.status).toBe('loaded');
    reopened.close();
  });

  it('[M3-PER-02] refuses a portable export above 8 MiB without changing the stored world', async () => {
    const factory = new IDBFactory();
    const dbName = 'm3-archive-too-large';
    const { registry, store, result } = await migrated(factory, dbName, 'm3-archive-too-large');
    const before = await store.readArchivedObjectiveEvents(result.worldId, registry);
    const oversized = {
      format: 'shinobi-chronicles-save',
      formatVersion: 1,
      hashAlgorithm: 'canonical-json-sha256-v1',
      engineVersion: '0.5.0',
      contentManifestHash: `sha256:${'0'.repeat(64)}`,
      checksum: `sha256:${'0'.repeat(64)}`,
      exportedAtEpochMs: 0,
      state: { padding: 'x'.repeat(9 * 1024 * 1024) },
      objectiveHistory: {},
    };
    expect(() => serializeM3PortableArchive(oversized as never)).toThrow(/8.*MiB|export limit/i);
    const loaded = await store.loadM3(result.worldId, registry);
    expect(loaded.status).toBe('loaded');
    expect(await store.readArchivedObjectiveEvents(result.worldId, registry)).toEqual(before);
    store.close();
  });

  it('[M3-PER-05] rejects M2 heads, M2 portable history and format-1 nested history', async () => {
    const factory = new IDBFactory();
    const dbName = 'm3-archive-cross-version';
    const { registry, source } = await storedM2Source(factory, dbName, 'm3-archive-cross-version');
    const store = openM3SaveStore({ indexedDB: factory, dbName });
    expect(await store.loadM3(source.worldId, registry)).toMatchObject({
      status: 'incompatible',
      storedEngineVersion: '0.4.0',
      storedSchemaVersion: 4,
    });
    const m2Portable = JSON.stringify(createPortableArchive(source, 1_700_000_000_000, source.events));
    await expect(store.installPortableWithRegistry(m2Portable, registry)).rejects.toThrow();

    const { result } = { result: (await store.migrateStored(source.worldId, registry)) };
    const text = await store.exportPortableArchive(result.worldId, registry);
    const parsed = JSON.parse(text) as { objectiveHistory: { formatVersion: number } };
    parsed.objectiveHistory.formatVersion = 1;
    await expect(store.installPortableWithRegistry(JSON.stringify(parsed), registry)).rejects.toThrow();
    store.close();
  });

  it('[M3-PER-04] arbitrates concurrent stored migration to one target head and index', async () => {
    const factory = new IDBFactory();
    const dbName = 'm3-archive-concurrent';
    const { registry, source } = await storedM2Source(factory, dbName, 'm3-archive-concurrent');
    const left = openM3SaveStore({ indexedDB: factory, dbName });
    const right = openM3SaveStore({ indexedDB: factory, dbName });
    const outcomes = await Promise.all([
      left.migrateStored(source.worldId, registry),
      right.migrateStored(source.worldId, registry),
    ]);
    expect(outcomes.map((outcome) => outcome.alreadyMigrated).sort()).toEqual([false, true]);
    const [first, second] = outcomes;
    expect(second!.worldId).toBe(first!.worldId);
    expect((await left.loadM3(first!.worldId, registry)).status).toBe('loaded');
    left.close();
    right.close();
  });

  it('[M3-PER-04] arbitrates concurrent stored migration and portable import for the same source', async () => {
    const factory = new IDBFactory();
    const dbName = 'm3-archive-stored-portable-race';
    const { registry, source } = await storedM2Source(factory, dbName, 'm3-archive-stored-portable-race');
    const changed = { ...source, focusCharacterId: source.focusCharacterId === null ? source.characters[0]!.characterId : null };
    const portableText = JSON.stringify(createPortableArchive(changed, 1_700_000_000_000, source.events));
    const storedTarget = migrateM2SourceToM3(normalizeM2Source(source, source.events), registry).state.worldId;
    const portableTarget = migrateM2SourceToM3(normalizeM2Source(changed, source.events), registry).state.worldId;
    expect(storedTarget).not.toBe(portableTarget);

    const left = openM3SaveStore({ indexedDB: factory, dbName });
    const right = openM3SaveStore({ indexedDB: factory, dbName });
    const settled = await Promise.allSettled([
      left.migrateStored(source.worldId, registry),
      right.migratePortable(portableText, registry),
    ]);
    const fulfilled = settled.filter((outcome) => outcome.status === 'fulfilled');
    const rejected = settled.filter((outcome) => outcome.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason.message).toMatch(/Cannot migrate/);

    const winnerId = (fulfilled[0] as PromiseFulfilledResult<{ worldId: string }>).value.worldId;
    const loserId = winnerId === storedTarget ? portableTarget : storedTarget;
    expect((await left.loadM3(winnerId, registry)).status).toBe('loaded');
    expect((await left.loadM3(loserId, registry)).status).toBe('empty');
    left.close();
    right.close();
  });

  it('[M3-PER-04] keeps one winner and no orphan records when concurrent digests differ', async () => {
    const factory = new IDBFactory();
    const dbName = 'm3-archive-conflicting-digests';
    const { registry, source } = await storedM2Source(factory, dbName, 'm3-archive-conflicting-digests');
    const migration = await (async () => {
      const probe = openM3SaveStore({ indexedDB: factory, dbName: 'm3-archive-conflicting-digests-probe' });
      return probe;
    })();
    migration.close();

    const left = openM3SaveStore({ indexedDB: factory, dbName });
    const right = openM3SaveStore({ indexedDB: factory, dbName });
    const winner = await left.migrateStored(source.worldId, registry);
    const changed = structuredClone(source);
    changed.diagnostics.lastPulse += 1;
    const changedStore = openSaveStore({ indexedDB: factory, dbName });
    await changedStore.save(changed);
    changedStore.close();
    await expect(right.migrateStored(source.worldId, registry)).rejects.toThrow(/Cannot migrate/);
    expect((await left.loadM3(winner.worldId, registry)).status).toBe('loaded');
    const before = await readRawRecord(factory, dbName, source.worldId);
    expect(before).toBeDefined();
    left.close();
    right.close();
  });
});

async function budgetContextFixture(seed: string, factory = new IDBFactory()) {
  const registry = createM3MapRegistry();
  const base = createM3World({ seed, registry });
  const issuer = base.characters[0]!;
  const issuerOffice = base.politics.offices.find((office) => office.holderId === issuer.characterId)!;
  const issuerAccount = base.economy.accounts.find((account) => account.kind === 'settlement'
    && account.settlementId === issuerOffice.settlementId
    && account.resourceId === 'shinobi-m3:resource-currency')!;
  const destination = base.economy.accounts.find((account) => account.kind === 'settlement'
    && account.resourceId === 'shinobi-m3:resource-food'
    && account.settlementId !== issuerOffice.settlementId)!;
  const foodAccount = base.economy.accounts.find((account) => account.kind === 'settlement'
    && account.resourceId === 'shinobi-m3:resource-food')!;
  const contractId = deriveStableId('contract', `${base.worldId}|budget-context`);
  const escrowAccountId = deriveStableId('account', `escrow|${contractId}|shinobi-m3:resource-currency`);
  const created = m3ArchiveEventSchema.parse({
    eventFormatVersion: 3,
    id: formatSequenceId('evt', base.eventSequence + 1),
    monthIndex: 0,
    sequence: base.eventSequence + 1,
    participants: [{ kind: 'contract', id: contractId }],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'public_command',
    commandExecutionId: 'exec-contract-month-zero',
    type: 'contract_created',
    payload: {
      contractId,
      issuerCharacterId: issuer.characterId,
      issuerOfficeId: issuerOffice.officeId,
      issuerAccountId: issuerAccount.accountId,
      escrowAccountId,
      objective: { kind: 'deliver_resource', resourceId: 'shinobi-m3:resource-food', quantity: 1, destinationAccountId: destination.accountId },
      deadlineMonthIndex: 12,
      rewardResourceId: 'shinobi-m3:resource-currency',
      rewardQuantity: 1,
    },
  });
  const advanceId = commandIdSchema.parse('exec-advance-budget-context');
  const marker = m3ArchiveEventSchema.parse({
    eventFormatVersion: 3,
    id: formatSequenceId('evt', created.sequence + 1),
    monthIndex: 1,
    sequence: created.sequence + 1,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'inherited_pipeline',
    commandExecutionId: advanceId,
    type: 'month_advanced',
    payload: { year: 1, month: 2, pulse: 1 },
  });
  const settlementIds = [...base.economy.settlements]
    .map((settlement) => settlement.settlementId)
    .sort(compareStableIds);
  const settled = settlementIds.map((settlementId, index) => m3ArchiveEventSchema.parse({
    eventFormatVersion: 3,
    id: formatSequenceId('evt', marker.sequence + index + 1),
    monthIndex: 1,
    sequence: marker.sequence + index + 1,
    participants: [{ kind: 'settlement', id: settlementId }],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'economy_monthly',
    commandExecutionId: advanceId,
    type: 'settlement_month_settled',
    payload: {
      settlementId,
      resources: base.economy.accounts
        .filter((account) => account.kind === 'settlement' && account.settlementId === settlementId)
        .sort((left, right) => compareStableIds(left.resourceId, right.resourceId))
        .map((account) => ({
          resourceId: account.resourceId,
          produced: 0,
          requested: 0,
          consumed: 0,
          shortfall: 0,
          balanceAfter: account.balance,
        })),
    },
  }));
  const history = [...base.events, created, marker, ...settled];
  const ledger = [
    { entryId: formatSequenceId('ledger', 1), monthIndex: 0, accountId: issuerAccount.accountId, resourceId: issuerAccount.resourceId, delta: -1, reason: 'escrow_deposit' as const, counterpartyAccountId: escrowAccountId, contractId, commandExecutionId: null },
    { entryId: formatSequenceId('ledger', 2), monthIndex: 0, accountId: escrowAccountId, resourceId: issuerAccount.resourceId, delta: 1, reason: 'escrow_deposit' as const, counterpartyAccountId: issuerAccount.accountId, contractId, commandExecutionId: null },
    { entryId: formatSequenceId('ledger', 3), monthIndex: 1, accountId: foodAccount.accountId, resourceId: foodAccount.resourceId, delta: 2, reason: 'production' as const, counterpartyAccountId: null, contractId: null, commandExecutionId: advanceId },
  ];
  const state: M3WorldState = {
    ...base,
    clock: { monthIndex: 1 },
    tickCount: 1,
    characters: base.characters.map((character) => ({ ...character, ageMonths: 1 - character.birthMonthIndex })),
    contracts: [{
      contractId,
      issuerCharacterId: issuer.characterId,
      issuerOfficeId: issuerOffice.officeId,
      issuerAccountId: issuerAccount.accountId,
      recipientCharacterId: null,
      recipientRewardAccountId: null,
      escrowAccountId,
      objective: { kind: 'deliver_resource', resourceId: 'shinobi-m3:resource-food', quantity: 1, destinationAccountId: destination.accountId },
      deadlineMonthIndex: 12,
      rewardResourceId: 'shinobi-m3:resource-currency',
      rewardQuantity: 1,
      status: 'open',
      deliveredQuantity: 0,
    }],
    economy: {
      ...base.economy,
      accounts: [
        ...base.economy.accounts.map((account) => account.accountId === issuerAccount.accountId
          ? { ...account, balance: account.balance - 1 }
          : account.accountId === foodAccount.accountId
            ? { ...account, balance: account.balance + 2 }
            : account),
        { kind: 'escrow', accountId: escrowAccountId, contractId, resourceId: 'shinobi-m3:resource-currency', balance: 1 },
      ],
      ledger,
      ledgerSequence: ledger.length,
    },
    eventSequence: history.length,
    events: history,
    currentMonthEventCount: 1 + settled.length,
    currentMonthBirthCount: 0,
    currentMonthCommandExecutionIds: [advanceId],
  };
  const store = openM3SaveStore({ indexedDB: factory, dbName: `${seed}-db` });
  await store.save(state, history, registry);
  return { registry, state, store, factory, dbName: `${seed}-db`, contractId, advanceId, settlementIds };
}

function budgetInput(context: Awaited<ReturnType<ReturnType<typeof openM3SaveStore>['readM3ArchiveContext']>>) {
  return {
    monthIndex: context.budget.monthIndex,
    historyComplete: true,
    legacyEventCount: context.budget.legacyEventCount,
    activeContractIdsAtMonthEntry: context.budget.activeContractIdsAtMonthEntry,
    emissions: context.budget.emissions,
  };
}

describe('M3 archive budget context', () => {
  it('counts only the target month and prior month for generated next-month ledger suffixes', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 468 }),
      fc.integer({ min: 0, max: 468 }),
      fc.integer({ min: 0, max: 468 }),
      (olderCount, currentCount, nextMonthCount) => {
        const ledger = [
          ...Array.from({ length: olderCount }, () => ({ monthIndex: 0 })),
          ...Array.from({ length: currentCount }, () => ({ monthIndex: 1 })),
        ];
        const retained = retainedM3LedgerSuffixCount(ledger, 2, 'next');
        expect(retained).toBe(currentCount);
        expect(retainedM3LedgerSuffixCount(ledger, 1, 'current')).toBe(ledger.length);
        expect(checkM3LedgerDetailSuffixBudget(2, retained + nextMonthCount, true)).toEqual({ ok: true });
        expect(checkM3LedgerDetailSuffixBudget(2, 937, true))
          .toEqual({ ok: false, code: 'LEDGER_MONTH_BUDGET_EXCEEDED' });
      },
    ), { seed: 20261219, numRuns: 100 });
  });

  it('[M3-PER-06] reads current-month budget inputs and runs the frozen guards against staged commands', async () => {
    const fixture = await budgetContextFixture('m3-archive-context-current');
    const { state, store, contractId, advanceId, settlementIds } = fixture;
    try {
      const context = await store.readM3ArchiveContext(state.worldId, state.revision, 1, []);
      expect(context.worldId).toBe(state.worldId);
      expect(context.headRevision).toBe(state.revision);
      expect(context.facts).toEqual([]);
      expect(context.budget).toEqual({
        monthIndex: 1,
        targetMonthStatus: 'current',
        legacyEventCount: 0,
        emissions: [
          { budgetClass: 'inherited_pipeline', source: 'monthly', commandExecutionId: advanceId, contractId: null, settlementId: null },
          ...settlementIds.map((settlementId) => ({
            budgetClass: 'economy_monthly',
            source: 'monthly',
            commandExecutionId: advanceId,
            contractId: null,
            settlementId,
          })),
        ],
        activeContractIdsAtMonthEntry: [contractId],
        ledgerEntryCount: 1,
        retainedLedgerSuffixCount: 3,
      });
      expect(checkM3EventBudget(budgetInput(context))).toEqual({ ok: true });
      expect(checkM3LedgerMonthBudget(1, context.budget.ledgerEntryCount, true)).toEqual({ ok: true });
      expect(checkM3LedgerDetailSuffixBudget(1, context.budget.retainedLedgerSuffixCount, true)).toEqual({ ok: true });

      const staged = {
        ...budgetInput(context),
        emissions: [...context.budget.emissions, {
          budgetClass: 'public_command' as const,
          source: 'public_command' as const,
          commandExecutionId: 'exec-staged-public-command',
          contractId: null,
          settlementId: null,
        }],
      };
      expect(checkM3EventBudget(staged)).toEqual({ ok: true });
      expect(checkM3LedgerMonthBudget(1, context.budget.ledgerEntryCount + 1, true)).toEqual({ ok: true });
    } finally {
      store.close();
    }
  });

  it('[M3-PER-06] derives the next unstarted month from the verified prior month end', async () => {
    const fixture = await budgetContextFixture('m3-archive-context-next');
    const { state, store, contractId, advanceId, settlementIds } = fixture;
    try {
      const context = await store.readM3ArchiveContext(state.worldId, state.revision, 2, []);
      expect(context.budget).toEqual({
        monthIndex: 2,
        targetMonthStatus: 'next',
        legacyEventCount: 0,
        emissions: [],
        activeContractIdsAtMonthEntry: [contractId],
        ledgerEntryCount: 0,
        retainedLedgerSuffixCount: 1,
      });
      expect(checkM3LedgerDetailSuffixBudget(
        2,
        context.budget.retainedLedgerSuffixCount + 935,
        true,
      )).toEqual({ ok: true });
      const staged = {
        ...budgetInput(context),
        emissions: [
          ...settlementIds.map((settlementId) => ({
            budgetClass: 'economy_monthly' as const,
            source: 'monthly' as const,
            commandExecutionId: advanceId,
            contractId: null,
            settlementId,
          })),
          {
            budgetClass: 'contract_monthly' as const,
            source: 'monthly' as const,
            commandExecutionId: advanceId,
            contractId,
            settlementId: null,
          },
        ],
      };
      expect(checkM3EventBudget(staged)).toEqual({ ok: true });
      expect(checkM3EventBudget({
        ...staged,
        emissions: staged.emissions.map((emission) => emission.budgetClass === 'contract_monthly'
          ? { ...emission, contractId: deriveStableId('contract', `${state.worldId}|inactive`) }
          : emission),
      })).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });

      await expect(store.readM3ArchiveContext(state.worldId, state.revision, 0, []))
        .rejects.toBeInstanceOf(ArchiveError);
      await expect(store.readM3ArchiveContext(state.worldId, state.revision, 3, []))
        .rejects.toBeInstanceOf(ArchiveError);
    } finally {
      store.close();
    }
  });

  it('[M3-PER-06] checks the revision even when no fact requests are supplied', async () => {
    const fixture = await budgetContextFixture('m3-archive-context-revision');
    const { state, store } = fixture;
    try {
      await expect(store.readM3ArchiveContext(state.worldId, state.revision - 1, 1, []))
        .rejects.toBeInstanceOf(M3SaveConflictError);
      await expect(store.readM3ArchiveContext('m3-archive-context-missing-world', state.revision, 1, []))
        .rejects.toBeInstanceOf(M3SaveConflictError);
      expect((await store.readM3ArchiveContext(state.worldId, state.revision, 1, [])).facts).toEqual([]);
    } finally {
      store.close();
    }
  });

  it('[M3-PER-06] keeps copied legacy events and the migration emission in a migration month', async () => {
    const factory = new IDBFactory();
    const dbName = 'm3-archive-context-migration';
    const { registry, store, result } = await migrated(factory, dbName, 'm3-archive-context-migration');
    try {
      const history = await store.readArchivedObjectiveEvents(result.worldId, registry);
      const monthIndex = result.state.clock.monthIndex;
      expect(monthIndex).toBe(1);
      const monthEvents = history.filter((event) => event.monthIndex === monthIndex);
      const legacyEventCount = monthEvents.filter((event) => !('eventFormatVersion' in event) || event.eventFormatVersion !== 3).length;
      const migrationEmissionCount = monthEvents.filter((event) => 'eventFormatVersion' in event
        && event.eventFormatVersion === 3 && event.budgetClass === 'migration').length;
      expect(legacyEventCount).toBeGreaterThan(0);
      expect(migrationEmissionCount).toBeGreaterThan(0);

      const current = await store.readM3ArchiveContext(result.worldId, result.state.revision, monthIndex, []);
      expect(current.budget).toMatchObject({
        monthIndex,
        targetMonthStatus: 'current',
        legacyEventCount,
        activeContractIdsAtMonthEntry: [],
        ledgerEntryCount: result.state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length,
        retainedLedgerSuffixCount: result.state.economy.ledger.length,
      });
      expect(current.budget.emissions).toHaveLength(migrationEmissionCount);
      expect(current.budget.emissions.every((emission) => emission.source === 'migration')).toBe(true);

      const next = await store.readM3ArchiveContext(result.worldId, result.state.revision, monthIndex + 1, []);
      expect(next.budget).toMatchObject({
        monthIndex: monthIndex + 1,
        targetMonthStatus: 'next',
        legacyEventCount: 0,
        emissions: [],
        activeContractIdsAtMonthEntry: [],
        ledgerEntryCount: 0,
      });
    } finally {
      store.close();
    }
  });

  it('[M3-PER-06] returns 48 fact requests in input order through one archive snapshot', async () => {
    const counter = countSnapshots(new IDBFactory());
    const fixture = await contractFactsFixture('m3-archive-context-facts', counter.factory);
    const { state, store, contractId, deliveryId } = fixture;
    try {
      const requests = Array.from({ length: M3_MAX_ACTIVE_CONTRACTS }, (_, index) => index === 0
        ? { contractId, deliveryId }
        : index === M3_MAX_ACTIVE_CONTRACTS - 1
          ? { contractId }
          : {
              contractId: deriveStableId('contract', `${state.worldId}|context-${index}`),
              deliveryId: deriveStableId('delivery', `${state.worldId}|context-delivery-${index}`),
            });
      const before = counter.snapshotCount();
      const context = await store.readM3ArchiveContext(state.worldId, state.revision, 0, requests);
      expect(counter.snapshotCount() - before).toBe(1);
      expect(context.facts).toHaveLength(M3_MAX_ACTIVE_CONTRACTS);
      expect(context.facts[0]).toMatchObject({
        headRevision: state.revision,
        terminalSettlement: { type: 'contract_settled', payload: { contractId, outcome: 'completed' } },
        deliveryReceipt: { type: 'resources_transferred', payload: { contractId, deliveryId } },
      });
      expect(context.facts[M3_MAX_ACTIVE_CONTRACTS - 1]).toEqual({
        headRevision: state.revision,
        terminalSettlement: context.facts[0]!.terminalSettlement,
        deliveryReceipt: null,
      });
      expect(context.budget.targetMonthStatus).toBe('current');
      expect(context.budget.monthIndex).toBe(0);
      const batch = await store.readArchivedContractFactsBatch(state.worldId, state.revision, requests);
      expect(context.facts).toEqual(batch);
    } finally {
      store.close();
    }
  });

  it('[M3-PER-06] fails closed when an archived batch is damaged', async () => {
    const fixture = await budgetContextFixture('m3-archive-context-damaged');
    const { state, store, factory, dbName, contractId } = fixture;
    try {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = factory.open(dbName);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction('objectiveEvents', 'readwrite');
        const batches = transaction.objectStore('objectiveEvents');
        const read = batches.index('worldId').getAll(state.worldId);
        read.onsuccess = () => {
          for (const batch of read.result as unknown[]) {
            batches.put({ ...(batch as Record<string, unknown>), checksum: `sha256:${'0'.repeat(64)}` });
          }
        };
        read.onerror = () => reject(read.error);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
      database.close();

      await expect(store.readM3ArchiveContext(state.worldId, state.revision, 1, [{ contractId }]))
        .rejects.toBeInstanceOf(ArchiveError);
      await expect(store.readM3ArchiveContext(state.worldId, state.revision, 2, []))
        .rejects.toBeInstanceOf(ArchiveError);
    } finally {
      store.close();
    }
  });

  it('[M3-PER-06] classifies only the current and next month across generated targets', async () => {
    const fixture = await budgetContextFixture('m3-archive-context-boundaries');
    const { state, store } = fixture;
    try {
      await fc.assert(fc.asyncProperty(fc.integer({ min: 0, max: 4 }), async (monthIndex) => {
        if (monthIndex === 1 || monthIndex === 2) {
          const context = await store.readM3ArchiveContext(state.worldId, state.revision, monthIndex, []);
          expect(context.budget.targetMonthStatus).toBe(monthIndex === 1 ? 'current' : 'next');
          expect(context.budget.monthIndex).toBe(monthIndex);
        } else {
          await expect(store.readM3ArchiveContext(state.worldId, state.revision, monthIndex, []))
            .rejects.toBeInstanceOf(ArchiveError);
        }
      }), { seed: 20261203, numRuns: 10 });
    } finally {
      store.close();
    }
  });
});
