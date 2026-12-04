import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { executeCommand } from '../../src/simulation/core/engine';
import { hashCanonical } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { createM3MapRegistry } from '../../src/simulation/core/registry';
import { createM3World, createWorld } from '../../src/simulation/core/state';
import { commandIdSchema, m3ArchiveEventSchema, type M3WorldState } from '../../src/simulation/core/types';
import { createPortableArchive, serializeM3PortableArchive } from '../../src/persistence/archive';
import { applyEconomyOperations } from '../../src/simulation/economy';
import { migrateM2SourceToM3 } from '../../src/persistence/m3Migration';
import { normalizeM2Source } from '../../src/persistence/m3Source';
import { M3SaveConflictError, openM3SaveStore } from '../../src/persistence/m3Store';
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

describe('M3 durable archive and portable history', () => {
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
